# Changelog

All notable changes to this project are documented in this file.

## [1.2.0] - 2026-12-01

### Changed

- Update supported Node.js engines to `^22.12.0 || ^24.0.0 || ^26.0.0` to align with Homebridge 2.5.
- Update development dependencies and toolchain to latest compatible releases (`homebridge` 2.5, `eslint` 10, `typescript` 6, `typescript-eslint` 8.74, `rimraf` 6.1, `nodemon` 3.1).
- Add a zero-dependency `node:test` unit test suite (`npm test`).

### Fixed

- Handle `pulseOnClose` API errors in `GateAccessory` by restoring prior door state and returning a proper HomeKit `SERVICE_COMMUNICATION_FAILURE`.
- Remove stale `Switch` or `GarageDoorOpener` services from cached accessories when changing `accessoryType`.
- Prevent `null` or blank string numeric settings from being coerced to `0` instead of falling back to defaults.
- Clean up momentary switch duplicate-tap handling and error-path timers in `SwitchAccessory`.
- Persist cached accessory updates after attaching handlers in `NimbioPlatform`.

## [1.1.1] - 2026-11-28

### Changed

- Update the GitHub repository, homepage, and issue tracker links after the account rename to `cole-dexter`.

## [1.1.0] - 2026-09-18

### Changed

- Align Node.js engine support with current Homebridge LTS requirements (`^22.10.0 || ^24.0.0`).
- Remove the `prepare` install script so installs do not run a local TypeScript build (published `dist/` is used as-is).
- Expand `config.schema.json` with an Advanced section covering accessory type, latch filters, timeouts, and related options.
- Report accessory `FirmwareRevision` from the package version.
- Polish README for verified-plugin guidelines (without claiming verified status).

### Fixed

- Normalize `package.json` repository URL to the standard GitHub form used by the Homebridge plugin template.

## [1.0.1] - Previous

Public npm release with UI-oriented setup and HomeKit auto-close timing for typical Nimbio homeowner keys.
