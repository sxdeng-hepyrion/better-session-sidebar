# better-session-sidebar

Two session-management tweaks for the DSH sidebar: workspace groups can follow the latest activity without losing the order you had, and every session row carries a state marker.

## 1. Activity ordering that keeps the old order

Workspace groups render in the Host's durable workspace order; the "last updated" sort only reorders sessions inside a group. The plugin subscribes to session events on the Host and moves the workspace of the most recently active session to the front.

The important part is that it does **not** throw away your arrangement:

- before the very first reorder it saves the current order as a snapshot (`$DSH_HOME/better-session-sidebar/order.json`);
- later reorders never overwrite that snapshot;
- setting `mode` to `manual` and restarting writes the snapshot back exactly and stops reordering.

Manual ordering still exists; activity ordering is an additional mode, and switching back is lossless.

## 2. The row state marker: red for unread, yellow while waiting for you

The status cell before a row's title is the Host's: an animated spinner while running, a green dot for an unread completion, a warning dot for a pending approval, plan review or question, and nothing while idle.

The plugin replaces the non-running status dot in a sidebar session row with a 14px disc: red for completed, failed and unread work, and yellow (`#ffc400`) while the session waits for an approval, a plan review or an answer. The yellow disc has the same size, shape and layers as the red one. The rule is scoped to session rows (the `data-row-key="session:<id>"` attribute, with the generated `sessionRow` class name as a fallback), because the Host renders the same `data-state` dots in file cards, tool calls and other panels. That took two attempts to get right:

- The Host paints the disc with a `background` image and repeats `data-state` on more than one element, so the first rule only set `background-color` and produced a red square around the leftover green disc.
- The current rule resets `background`/`background-image`, rounds every layer, sizes them to 14px, and covers pseudo-elements and children too.

Idle rows get no marker at all (the earlier gray dot is gone), so a never-opened session stays blank. If a future Host build changes this markup the rule stops applying — the markers simply fall back to the Host colors.

## 3. Delete and batch operations

The row menu gains a "Delete session" entry: the first click turns it into a red confirmation, the second one performs the deletion. The Host has no delete API, so the plugin does it: the request passes a same-origin check, a running session is refused, the log directory is taken from the persistence snapshot and verified to be exactly `$DSH_HOME/sessions/<project>/<session>`, and only then removed, after which the archive and pin entries are dropped.

The sidebar footer has a "Batch" button that lists workspaces with their session counts and offers "Archive all", "Unarchive all" and "Delete all" per workspace. Deletion skips running sessions and reports the failure count.

Deleting no longer reloads the page (that `location.reload()` was the flash you saw that looked like a restart). The row leaves the list on the next natural refresh; the batch panel carries its own "Reload page" button when you want it immediately.

## Configuration

Override the `config` of the `better-session-sidebar` row in the profile's `cordis.patch.yml`:

```yaml
- id: better-session-sidebar
  config:
    mode: activity      # activity: reorder by activity; manual: restore the snapshot and stop
    debounceMs: 4000
    features:           # per-feature switches; omitted means enabled
      ordering: true    # workspace ordering by activity
      delete: true      # the row menu's permanent delete entry
      batch: true       # the sidebar footer's Batch button
      redMarker: true   # red/yellow status dots in session rows
```

Turning one off needs neither an uninstall nor disabling the whole plugin: set the boolean in `features`. Host-side features (ordering, delete, batch) take effect when the plugin reloads — restart DSH if the edit does not hot-reload; the browser-side switches (`delete`, `batch`, `redMarker`) are read from the Host when the page loads, so a refresh applies them.

To stop the plugin entirely while keeping it installed, switch `better-session-sidebar` off on the Plugins page (dsh-market writes a `- id: better-session-sidebar` + `disabled: true` row into `cordis.patch.yml`). Config and the order snapshot stay, and re-enabling resumes. Only "Remove plugin" uninstalls it.

The state file is `$DSH_HOME/better-session-sidebar/order.json` and holds `mode` plus `manualOrder`. Deleting it starts over: the next launch snapshots whatever order exists then.

## Limitations

- Reordering happens only when a session appends a new durable event; merely opening an old session emits nothing.
- The snapshot is the order from before the plugin's first reorder. If you drag workspaces afterwards, the snapshot does not follow, and `manual` restores the snapshot rather than your latest drag.
- The red and yellow markers come from a stylesheet override keyed on the Host's state-dot `data-state` values, scoped to sidebar session rows by the row's `data-row-key="session:<id>"` attribute with the generated `sessionRow` class name as a fallback. The Host reports pending approvals, plan reviews and questions as `warning`, which becomes yellow; unread completions and failures become red. If a future Host build changes both, the override stops applying silently (the markers fall back to the Host colors); nothing else is affected.
- The idle gray dot does not separate "opened" from "never run": the Host treats both as idle, which matches the reading you asked for ("gray again after opening").
- The running spinner is left exactly as the Host renders it. Making it red needs a second rule aimed at its stroke, not its background.
- Dot size and the red/yellow colors are `UNREAD_DOT_PX` / `UNREAD_DOT_COLOR` / `WAITING_DOT_COLOR` at the top of `client.js`.

## Install

Local directory: DSH **Plugins** → **Add plugin** → pick this directory, or use `plugin_manager` `install_bundle` with this directory as the target. The package is ready for npm but has not been published yet; once it is, `dsh plugin add better-session-sidebar` installs it.

The Host half applies immediately; the browser half needs one page reload.

## Layout

- `index.js` — Host half: waits for `workspaceRegistry`, reads the state file, subscribes to `session/event`, and after the debounce calls `insertBefore(workspaceId, currentFirstWorkspace)`; in `manual` mode it appends each saved id back in order.
- `client.js` — browser half: registers a red dot into `sidebar.session.row.leading`.
- `test/` — unit tests for the ordering and snapshot decisions.

## License

MIT
