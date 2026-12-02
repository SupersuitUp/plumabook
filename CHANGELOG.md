# Changelog

## 0.1.1

- The do-not-contact check now refuses a listed name written right before a proof mark. Before, "met Zed Quill¹" passed, because the mark was read as part of the last word. Superscript and subscript digits now break words the way punctuation does, in texts and in list entries alike.
- `normalizeName` changes only for text that holds those digits, so hashes made with `dncHash` from plain names stay the same. A copy of this check on another machine must make the same change to keep its parity test green.

## 0.1.0

First release, moved from an app's own PlumaBook tile with its tests, with no change in behaviour.

- The rules, pure: the proof rule, the do-not-contact check by hashes, and the gate on words a machine writes.
- `createPlumabookStore(host)`: posts, removal kept forever, kinds per member. New: `removal: 'author'` lets only a post's author take it down; `removePost` and `restorePost` answer `'removed'`/`'restored'`, `'missing'` or `'not-yours'`.
- `createPlumabookHandlers(host)`: the feed, post, kinds, posts, engage and upload doors, over the app's session, agent keys, conversations and uploads.
