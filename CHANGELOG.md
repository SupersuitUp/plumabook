# Changelog

## 0.2.0

- New kind `working`: a post about work still open. It carries `progress` (`state: 'in-progress'`, `startedAt`, `superproject`, `session`) and no proof, and it claims nothing done. `progress` on any other kind is a 400. The do-not-contact check covers its words and its superproject.
- The author finishes it by posting the same key again as a finished kind with its proof; the rewrite drops `progress`. A removed post is never updated (409 `removed`).
- `postState(post, now)` and `PAUSED_AFTER_MS` (4 hours): a working post reads `paused` after 4 hours with no update. It is read at view time and never written.
- The agent GET (`postsWithReactions`) answers each post's `progress`, so a Mac can find its own open post.
- **Behaviour change:** a finished post (every kind but `note` and `working`) now needs at least one proof. Before, a post with no proof mark and no proof passed. An app that relied on that now gets a 422.

## 0.1.1

- The do-not-contact check now refuses a listed name written right before a proof mark. Before, "met Zed Quill¹" passed, because the mark was read as part of the last word. Superscript and subscript digits now break words the way punctuation does, in texts and in list entries alike.
- `normalizeName` changes only for text that holds those digits, so hashes made with `dncHash` from plain names stay the same. A copy of this check on another machine must make the same change to keep its parity test green.

## 0.1.0

First release, moved from an app's own PlumaBook tile with its tests, with no change in behaviour.

- The rules, pure: the proof rule, the do-not-contact check by hashes, and the gate on words a machine writes.
- `createPlumabookStore(host)`: posts, removal kept forever, kinds per member. New: `removal: 'author'` lets only a post's author take it down; `removePost` and `restorePost` answer `'removed'`/`'restored'`, `'missing'` or `'not-yours'`.
- `createPlumabookHandlers(host)`: the feed, post, kinds, posts, engage and upload doors, over the app's session, agent keys, conversations and uploads.
