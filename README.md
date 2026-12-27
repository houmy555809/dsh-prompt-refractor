# dsh-prompt-refractor

English | [中文](README.zh.md)

A [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) web plugin that **refines and expands each outgoing prompt with DeepSeek Flash and the full conversation context before you send it**. If a refined version is produced, the composer switches to an inline editing card; you edit and confirm, and only then does the final prompt reach the model.

> Community plugin, not an official DeepSeek package. DSH and DeepSeek Harness are projects of their respective owners.

- **Package:** [`dsh-prompt-refractor`](https://www.npmjs.com/package/dsh-prompt-refractor) (once published)
- **License:** MIT
- **Compatibility:** DSH `>=0.2.1-rc.2 <0.3.0` (tested on `0.2.1-rc.2`), Web profile, Node.js >= 20

## Preview

| Generating | Editable result (light) |
| --- | --- |
| ![Generating](docs/refine-loading-dark.png) | ![Light editor](docs/refine-light.png) |

Dark theme:

![Dark editor](docs/refine-dark.png)

Both views use the host's composer tokens (`--dsw-alias-*`, elevation, radius, input-card fill), so the takeover matches DSH's own question/approval cards and follows light/dark themes and Chinese/English locales.

## How it works

1. Write a message in any session's composer and press `Enter`, `Cmd/Ctrl+Enter`, or the Send button.
2. Instead of sending immediately, the browser opens the **Prompt Refractor** card in the composer seat and calls `deepseek-flash` with:
   - the **full derived conversation history** of the current session (`agent.session.deriveMessages()` — user, assistant, tool results and developer context; system prompts and reasoning are excluded), and
   - your current draft.
3. When the result arrives, it appears in an editable textarea:
   - **Send** (or `Cmd/Ctrl+Enter`): sends the edited text to the model. The original attachments stay attached.
   - **Refine again**: regenerates from the original draft.
   - **Send original**: skips refinement and sends your original draft unchanged.
   - **Cancel**, `Esc`, or the corner `×`: closes the card and keeps your original draft intact.
4. The **final edited prompt** is what enters the session log and reaches the model. The refiner request is an auxiliary model call and is not written to the session log.

Not intercepted (sent the normal DSH way):

- slash commands and drafts starting with `/` (they are commands, not model messages);
- attachment-only submissions with an empty draft.

### Failure handling

The card shows a localized error with retry actions if the call fails: missing session, empty output, model authentication/quota/rate-limit errors, context overflow, timeout, network failure, or an invalid result. A refined prompt that starts with `/` is blocked in the editor so it can never accidentally run as a slash command; the Host strips such a leading slash from model output as a second line of defense.

### Privacy and data flow

- The plugin itself sends no telemetry. The only network request it adds is the same-origin POST from the browser to this Host's `/prompt-refractor/refine` route.
- To refine a prompt, the current draft and the session history listed above are sent through the DSH-configured LLM route (`deepseek-official` / `deepseek-flash` by default) to the configured provider. That is the same provider your model requests use, subject to your DSH/DeepSeek account settings and retention policies.
- The refinement request and raw draft are not stored in the session log. The final prompt you confirm is submitted normally through DSH's composer path.
- Both Host routes are guarded by `ctx.connection.admit(req)`, the same host/origin + session-cookie fence as the DSH Web API. Unauthenticated requests get `401`.

## Requirements

- DSH Web profile on version `0.2.1-rc.2` or later within `0.2.x` (`engines.dsh`: `>=0.2.1-rc.2 <0.3.0`).
- A working model route for refinement. The default config uses `provider: deepseek-official` and `model: deepseek-flash`; make sure that route is available and authenticated in your DSH profile (the plugin does not store or read credentials itself).
- Node.js 20+ for development and packaging.

## Installation

### From npm (recommended once published)

```bash
dsh plugin --profile web add dsh-prompt-refractor
```

Then start DSH Web (`dsh web`), or refresh an already open page. If your DSH build does not hot-load newly installed bundles, restart `dsh web`.

### From a GitHub release tarball

Download `dsh-prompt-refractor-0.1.0.tgz` from the release page, then:

```bash
dsh plugin --profile web add /absolute/path/to/dsh-prompt-refractor-0.1.0.tgz
```

The CLI initializes a web profile if needed and adds the bundle to it. Refresh the page / restart DSH Web afterwards.

### From a local checkout

```bash
pnpm install
dsh plugin --profile web add "$PWD"
```

The profile will link to this directory, so later edits are picked up on DSH's next recomposition/restart. For tests and packaging you also need the dev dependencies:

```bash
pnpm install
```

### Verify the installation

- In DSH Web → Plugins, the bundle **Prompt Refractor** should be listed and enabled; its title/description come from `locale/en.json` and `locale/zh.json`, with `icon.svg` as artwork.
- In an open Web page, the browser console can check the route:
  ```js
  await (await fetch('/prompt-refractor/health')).json()
  // { ok: true, provider: 'deepseek-official', model: 'deepseek-flash', hasLlm: true, routeResolved: true, modelName: '…' }
  ```
  This endpoint performs no model call.
- Send a message: the refinement card should replace the composer and show the generated text.

### Removing / disabling

Use DSH's Plugins page to disable or remove the bundle, or remove it from the profile's package (e.g. `dsh plugin --profile web remove dsh-prompt-refractor`). The bundle patch only inserts one row (`id: prompt-refractor`); if you copied it into a custom patch, delete that row too. No session data or schema is owned by the plugin, so uninstalling is lossless.

## Configuration

The bundle patch inserts the row with defaults below. Override them in your profile's `cordis.patch.yml` under `id: prompt-refractor`:

```yaml
- id: prompt-refractor
  config:
    provider: deepseek-official
    model: deepseek-flash
    maxOutputTokens: 4096
    timeoutMs: 60000
```

| Field | Default | Description |
| --- | --- | --- |
| `provider` | `deepseek-official` | DSH LLM route used for refinement |
| `model` | `deepseek-flash` | Refinement model id |
| `maxOutputTokens` | `4096` | Output cap for one refinement (1–1,000,000) |
| `timeoutMs` | `60000` | End-to-end deadline for one call (1–600,000 ms) |

The Host exposes this as a real Cordis/schemastery `Config`, so DSH validates values at activation and the Plugin Manager can render their schema. The refiner uses the least reasoning effort offered by the route (for `deepseek-flash` this is `low`) to keep the auxiliary call fast.

The UI labels the model as “DeepSeek Flash” and does not dynamically read the configured model name; if you switch `provider`/`model`, the refinement still uses your configured model, while the card copy may still say DeepSeek Flash. Adjust `client.js` if you need a different label.

## Compatibility and scope

- The plugin requires the DSH **Web** app (`webServer` + `connection` services). With those services or `llm`/`agents` absent, it is inert: no routes are registered.
- Host features were built against DSH `0.2.1-rc.2` internals: public `ctx.llm`, `ctx.agents`, `ctx.webServer`, `ctx.connection`, `session.deriveMessages()` and the browser's `conversation.composer` chain / `uiSession.registerPendingInteraction` / input machine. Major DSH changes may require a plugin update; the `engines.dsh` range is intentionally narrow.
- Inline `@` references in the draft are expanded by DSH's composer projection and arrive as plain text; after refinement the editor is plain text (reference chips are not re-created). Images and files attached to the draft are kept.
- For a busy session, confirming a refinement uses the composer's default submission path; the original `Cmd/Ctrl+Enter` steer intent is not guaranteed to be preserved. Slash commands are never intercepted.
- After Cancel/Esc, focus returns to the page rather than the composer; the original draft is restored and clicking the composer resumes editing.
- Full history is sent by default. Only when the serialized transcript would exceed 12 MB are the oldest entries omitted, and the system prompt states how many were dropped. Provider context-window overflow is returned as a readable error (`422 context-overflow`).

## Development

Requirements: Node.js >= 20, pnpm, and (for the browser/Cordis integration tests) network access to install dev dependencies.

```bash
pnpm install
pnpm test        # node --test test/
```

The test suite has 67 tests:

- `test/host.test.mjs` — fake-context Host tests: full-history transcription, prompt framing/language, stream assembly, timeout/abort, authentication fence, error mapping, method/body validation, config validation, etc.
- `test/cordis.test.mjs` — real `@deepseek-ai/cordis` activation tests: injection-scoped service access, route effects and disposal, config rejection, inertness without required services. These tests skip automatically if dev dependencies are not installed.

Browser end-to-end verification was performed with Playwright against an isolated DSH profile (fresh `DSH_HOME`, real model credentials): Enter/click interception, edit-then-send, second-turn context carry-over, Cancel/Esc, Send original, slash guard, error states, Chinese/English locale and light/dark themes. The frozen test artifact (installed from the tarball) was also verified in a fresh DSH profile via `/prompt-refractor/health` and a complete refine → edit → send flow.

### Project layout

| Path | Purpose |
| --- | --- |
| `index.js` | Host plugin: auth-guarded HTTP routes, history transcription, LLM call and stream assembly, deadline/error mapping |
| `client.js` | Browser plugin: send interception, pending-interaction publication, composer takeover editor, locale dictionaries, token-based CSS |
| `cordis.patch.yml` | Bundle patch: inserts the `prompt-refractor` row with default config |
| `locale/*.json` | Plugin Manager / bundle display title and description |
| `icon.svg` | Original icon |
| `README.md`, `README.zh.md` | English and Chinese documentation |
| `docs/` | UI screenshots |
| `test/` | Host and Cordis tests |

### Design notes

- **One operation, one Host implementation.** The browser only calls the two same-origin routes; no model logic lives in the client.
- **Composer takeover through official extension points.** The plugin publishes a `SessionPendingInteraction` (`kind: 'prompt-refinement'`, precedence 5) and registers a `conversation.composer` chain entry. The default composer remains mounted beneath it and is restored on close; the plugin does not replace the app root or write DOM outside its component.
- **No external Client packages.** Only host-provided React is requested; controls are plain elements styled with host tokens. No `dsh-client-ui-primitives` import.
- **Read-only with respect to sessions.** No new session event types are appended and history is never mutated. The only session interaction is the normal composer submission after confirmation.
- **No static dependency on DSH packages other than schemastery.** All Harness services come from the Cordis context; `@deepseek-ai/schemastery` is declared as a normal runtime dependency, `@deepseek-ai/cordis` is a dev dependency for the real-runtime tests.

## Packaging and publishing

The repository is set up for npm and GitHub release publishing.

```bash
# 1. Install dev deps and run tests
pnpm install
pnpm test

# 2. Produce the release tarball (prepack runs the tests; output goes to release/, ignored by git)
npm pack --pack-destination release
tar -tzf release/dsh-prompt-refractor-0.1.0.tgz     # inspect the exact file list
npm pack --dry-run                                  # optional: preview contents/size

# 3. Publish to npm (requires npm login and ownership of the name)
npm login
npm publish --dry-run
npm publish            # publishConfig.access = public; prepack runs tests again

# 4. Tag and make the GitHub release, attaching the tarball as an asset
git tag v0.1.0
git push --tags
```

Before the first publish:

1. The repository metadata is configured for **<https://github.com/houmy555809/dsh-prompt-refractor>**. If you publish from a fork or a renamed repository, update `repository`, `homepage`, `bugs`, and `author` in `package.json` and the links in both READMEs first.
2. The npm name `dsh-prompt-refractor` was unclaimed when this package was prepared; verify again before publishing (`npm view dsh-prompt-refractor version` should 404). If it is taken, choose another name and update `name`, `cordis.patch.yml`, the loader `id` in `client.js`, and README install commands together.
3. Check `engines.dsh` against the DSH release you target. The current range is `>=0.2.1-rc.2 <0.3.0`.
4. Do not commit `node_modules/` or `release/`; both are ignored.

The tarball produced by `npm pack` is self-contained for runtime: it includes `index.js`, `client.js`, the bundle patch, locales, icon, READMEs, LICENSE, docs and tests. `@deepseek-ai/schemastery` is installed as a runtime dependency by your package manager, while `@deepseek-ai/cordis` is only needed for the dev/runtime tests and can be omitted from published installs.

## License

[MIT](LICENSE) © 2026 Hou Muyang.
