import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { GateAccessory } from '../dist/accessories/gateAccessory.js';
import { SwitchAccessory } from '../dist/accessories/switchAccessory.js';
import { resolveConfig } from '../dist/config.js';
import { discoverLatches, openLatch } from '../dist/nimbio/api.js';
import { classifyGateStatus, displayNameForLatch, filterLatches } from '../dist/nimbio/types.js';

const Characteristic = {
  Manufacturer: 'Manufacturer',
  Model: 'Model',
  SerialNumber: 'SerialNumber',
  FirmwareRevision: 'FirmwareRevision',
  Name: 'Name',
  On: 'On',
  ObstructionDetected: 'ObstructionDetected',
  CurrentDoorState: {
    OPEN: 0,
    CLOSED: 1,
    OPENING: 2,
    CLOSING: 3,
    STOPPED: 4,
  },
  TargetDoorState: {
    OPEN: 0,
    CLOSED: 1,
  },
};

const Service = {
  AccessoryInformation: 'AccessoryInformation',
  GarageDoorOpener: 'GarageDoorOpener',
  Switch: 'Switch',
};

class MockHapStatusError extends Error {
  constructor(status) {
    super(`HAPStatus(${status})`);
    this.hapStatus = status;
  }
}

function createMockService(name) {
  const values = new Map();
  const handlers = new Map();
  const service = {
    name,
    values,
    handlers,
    setCharacteristic(char, value) {
      values.set(char, value);
      return service;
    },
    updateCharacteristic(char, value) {
      values.set(char, value);
      return service;
    },
    getCharacteristic(char) {
      if (!handlers.has(char)) {
        handlers.set(char, {});
      }
      const entry = handlers.get(char);
      const chain = {
        onGet(fn) {
          entry.get = fn;
          return chain;
        },
        onSet(fn) {
          entry.set = fn;
          return chain;
        },
      };
      return chain;
    },
  };
  return service;
}

function createMockAccessory(device, initialServices = []) {
  const services = new Map([
    [Service.AccessoryInformation, createMockService(Service.AccessoryInformation)],
  ]);
  for (const svcName of initialServices) {
    services.set(svcName, createMockService(svcName));
  }
  const removed = [];
  return {
    UUID: 'test-uuid',
    displayName: device.name,
    context: { device: { ...device } },
    services,
    removed,
    getService(svcName) {
      return services.get(svcName);
    },
    addService(svcName) {
      const svc = createMockService(svcName);
      services.set(svcName, svc);
      return svc;
    },
    removeService(svc) {
      removed.push(svc.name);
      services.delete(svc.name);
    },
  };
}

function createMockPlatform() {
  const logs = { info: [], warn: [], error: [], debug: [] };
  return {
    Service,
    Characteristic,
    log: {
      info: (...args) => logs.info.push(args.join(' ')),
      warn: (...args) => logs.warn.push(args.join(' ')),
      error: (...args) => logs.error.push(args.join(' ')),
      debug: (...args) => logs.debug.push(args.join(' ')),
    },
    api: {
      hap: {
        HapStatusError: MockHapStatusError,
        HAPStatus: { SERVICE_COMMUNICATION_FAILURE: -70402 },
      },
    },
    logs,
  };
}

describe('resolveConfig', () => {
  it('throws when apiKey is missing or blank', () => {
    assert.throws(() => resolveConfig({}), /API key/i);
    assert.throws(() => resolveConfig({ apiKey: '   ' }), /API key/i);
  });

  it('uses defaults when numeric fields are omitted, null, or blank strings', () => {
    const resolved = resolveConfig({
      apiKey: '  nimbio_live_abc  ',
      autoCloseSeconds: null,
      pollIntervalSeconds: '',
      timeoutSeconds: '   ',
    });
    assert.equal(resolved.apiKey, 'nimbio_live_abc');
    assert.equal(resolved.autoCloseSeconds, 15);
    assert.equal(resolved.pollIntervalSeconds, 30);
    assert.equal(resolved.timeoutSeconds, 45);
    assert.equal(resolved.accessoryType, 'garageDoor');
    assert.equal(resolved.openNote, 'HomeKit');
  });

  it('clamps out-of-range integer settings', () => {
    const resolved = resolveConfig({
      apiKey: 'nimbio_live_abc',
      autoCloseSeconds: 1,
      pollIntervalSeconds: 9999,
      timeoutSeconds: 5,
    });
    assert.equal(resolved.autoCloseSeconds, 5);
    assert.equal(resolved.pollIntervalSeconds, 3600);
    assert.equal(resolved.timeoutSeconds, 15);
  });
});

describe('types helpers', () => {
  it('classifies gate status strings conservatively', () => {
    assert.equal(classifyGateStatus('Open'), 'open');
    assert.equal(classifyGateStatus('held_open'), 'open');
    assert.equal(classifyGateStatus('Closed'), 'closed');
    assert.equal(classifyGateStatus('Opening...'), 'opening');
    assert.equal(classifyGateStatus('Closing'), 'closing');
    assert.equal(classifyGateStatus('Obstructed'), 'stopped');
    assert.equal(classifyGateStatus(null), 'unknown');
  });

  it('formats display names and filters latch IDs', () => {
    const latches = [
      { uniqueId: 'u1', latchId: 'l1', name: 'Main Gate', offline: false, heldOpen: false, scope: 'account', hasStatus: false },
      { uniqueId: 'u2', latchId: 'l2', name: 'Side Gate', offline: false, heldOpen: false, scope: 'account', hasStatus: false },
    ];
    assert.equal(displayNameForLatch(latches[0], { namePrefix: 'Home ', latchNames: { l1: 'Front Gate' } }), 'Home Front Gate');
    assert.deepEqual(filterLatches(latches, new Set(['l2'])).map(l => l.latchId), ['l2']);
  });
});

describe('discoverLatches and openLatch', () => {
  it('discovers active account latches and skips disabled/pending keys', async () => {
    const calls = [];
    const api = {
      me: async () => ({ accountId: 'acc1', key: { type: 'account', mode: 'live' } }),
      listAccountKeys: async () => [
        { id: 'k1', name: 'Disabled', disabled: true, pending: false, latches: [{ id: 'l0', name: 'Skip' }] },
        { id: 'k2', name: 'Active', disabled: false, pending: false, latches: [{ id: 'l1', name: 'Driveway', offline: false, heldOpen: false }] },
      ],
      accountOpen: async (keyId, latchId, note) => {
        calls.push({ keyId, latchId, note });
      },
      communityGateStatus: async () => {
        throw new Error('unexpected');
      },
      communityOpen: async () => {
        throw new Error('unexpected');
      },
    };

    const result = await discoverLatches(api);
    assert.equal(result.scope, 'account');
    assert.equal(result.latches.length, 1);
    assert.equal(result.latches[0].uniqueId, 'account:k2:l1');

    await openLatch(api, result.latches[0], 'HomeKit');
    assert.deepEqual(calls, [{ keyId: 'k2', latchId: 'l1', note: 'HomeKit' }]);
  });
});

describe('GateAccessory', () => {
  it('removes stale Switch service and recovers state when pulseOnClose fails', async () => {
    const device = {
      uniqueId: 'account:k1:l1',
      latchId: 'l1',
      keyId: 'k1',
      name: 'Driveway',
      offline: false,
      heldOpen: true,
      scope: 'account',
      hasStatus: false,
    };
    const accessory = createMockAccessory(device, [Service.Switch]);
    const platform = createMockPlatform();
    const api = {
      me: async () => ({}),
      listAccountKeys: async () => [],
      accountOpen: async () => {
        throw new Error('cellular timeout');
      },
      communityGateStatus: async () => ({ latches: [] }),
      communityOpen: async () => ({}),
    };
    const config = resolveConfig({ apiKey: 'nimbio_live_test', pulseOnClose: true });

    const handler = new GateAccessory(platform, accessory, api, config);
    assert.deepEqual(accessory.removed, [Service.Switch]);

    const gateService = accessory.getService(Service.GarageDoorOpener);
    const setTarget = gateService.handlers.get(Characteristic.TargetDoorState).set;
    const getCurrent = gateService.handlers.get(Characteristic.CurrentDoorState).get;
    const getTarget = gateService.handlers.get(Characteristic.TargetDoorState).get;

    assert.equal(getCurrent(), Characteristic.CurrentDoorState.OPEN);

    await assert.rejects(
      () => setTarget(Characteristic.TargetDoorState.CLOSED),
      err => err instanceof MockHapStatusError && err.hapStatus === -70402,
    );

    assert.equal(getCurrent(), Characteristic.CurrentDoorState.OPEN);
    assert.equal(getTarget(), Characteristic.TargetDoorState.OPEN);
    handler.destroy();
  });
});

describe('SwitchAccessory', () => {
  it('removes stale GarageDoorOpener service and handles errors cleanly', async () => {
    const device = {
      uniqueId: 'account:k1:l1',
      latchId: 'l1',
      keyId: 'k1',
      name: 'Driveway',
      offline: false,
      heldOpen: false,
      scope: 'account',
      hasStatus: false,
    };
    const accessory = createMockAccessory(device, [Service.GarageDoorOpener]);
    const platform = createMockPlatform();
    const api = {
      me: async () => ({}),
      listAccountKeys: async () => [],
      accountOpen: async () => {
        throw new Error('network error');
      },
      communityGateStatus: async () => ({ latches: [] }),
      communityOpen: async () => ({}),
    };
    const config = resolveConfig({ apiKey: 'nimbio_live_test', accessoryType: 'switch' });

    const handler = new SwitchAccessory(platform, accessory, api, config);
    assert.deepEqual(accessory.removed, [Service.GarageDoorOpener]);

    const switchService = accessory.getService(Service.Switch);
    const setOn = switchService.handlers.get(Characteristic.On).set;
    const getOn = switchService.handlers.get(Characteristic.On).get;

    await assert.rejects(
      () => setOn(true),
      err => err instanceof MockHapStatusError && err.hapStatus === -70402,
    );
    assert.equal(getOn(), false);
    handler.destroy();
  });
});
