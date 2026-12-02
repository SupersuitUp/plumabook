# Changelog

## 0.1.0

First release, moved from an app's own PlumaBook tile with its tests, with no change in behaviour.

- The rules, pure: the proof rule, the do-not-contact check by hashes, and the gate on words a machine writes.
- `createPlumabookStore(host)`: posts, removal kept forever, kinds per member. New: `removal: 'author'` lets only a post's author take it down; `removePost` and `restorePost` answer `'removed'`/`'restored'`, `'missing'` or `'not-yours'`.
- `createPlumabookHandlers(host)`: the feed, post, kinds, posts, engage and upload doors, over the app's session, agent keys, conversations and uploads.
