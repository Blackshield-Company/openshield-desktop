# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- Pocket: the top banner and bottom tab bar no longer draw under the status bar or the gesture bar. The shell pads with `env(safe-area-inset-*)`, and on Android the activity injects system bar and display-cutout insets when the WebView reports those env() values as 0. Desktop layout is unchanged.

### Added

- Tools screen (`/tools`) with four tabs, backed by the core toolbox API (`feat/tools-mcp-api`): switch native, capability and plugin tools on or off; enable or disable hook plugins; add, edit, remove, toggle and test MCP servers (stdio or SSE), with env and header values write-only; pick the active agent persona and see swarm roles. Changes need the master token; demo mode and older cores get a clear empty state instead of placeholder data.
- New chat sessions, including sessions opened by the first message, are created with `POST /api/v1/sessions` so they persist on the server. Sessions can be closed from the list with `DELETE /api/v1/sessions/:id`.
- The doctor panel understands the live `/api/v1/doctor` report shape (`checks`, `healthy`/`warning`/`critical`) and shows `fixes_applied` after an authenticated `POST /api/v1/doctor/fix`.

- The MCP tab shows each server's live connection state (connecting, connected, error with its message, retry countdown, tool count) from the core's connection pool and refreshes it while the tab is open; the **Test** button still does a one-off probe. Each connected server lists its tools with a switch per tool, stored as `mcp:<server>:<tool>` in `tools_disabled`. Needs a core with the live MCP pool (`feat/tools-mcp-api`); older cores show the saved settings without live status.

### Changed

- CI runs `npm audit --audit-level=high`, `svelte-check`, Vitest, the frontend build, `cargo fmt --check`, `cargo check`, Clippy with warnings denied, `cargo test` for the Tauri crate, and a Linux `.deb` Tauri build.
- SvelteKit 3, Vitest 5, and Vite 8 are aligned with the current Tauri dependencies. A full `npm audit` on 2026-12-06 reports zero vulnerabilities; no dependency advisories remain.

## [0.2.0] - 2026-10-16

### Changed

- **Black Steel look** — The app uses the shared OpenShield brand tokens: dark steel surfaces, warm off-white text and a crimson accent. SVG line icons replace emoji across navigation, headings, empty states, approvals and errors, and the shield mark sits in the side rail. The theme switch is labelled and native checkboxes are visible again.
- **Calmer disconnected state** — A quiet status strip with **Open settings**, plus a **Connect / Try Demo mode** card on the chat page, replaces the red banner. The re-pair banner on authentication errors is unchanged.
- **Animated knight** — The chat empty state shows the idle knight; while a reply streams the knight switches from thinking to working; the status strip shows thinking while connecting and error when disconnected. With reduced motion enabled in the OS, a still image is shown instead of the animation.
- **Brand assets** — App icons and favicon are regenerated from the Black Steel shield, and the README has a new hero image and badges.

## [0.1.0]

- Initial version: chat, sessions, approvals, memory browser, doctor and swarm views for a running `openshield serve` instance.
