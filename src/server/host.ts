import type { Firestore } from 'firebase-admin/firestore'
import type { Media, Post } from '../types.js'

// Everything the app hands PlumaBook. The module knows how the feed works; the app says who its members are, where
// things are kept, who is asking, and how its own conversations, uploads and storage links work.

/** What the store needs: the database, the three collections, and who counts as a member. */
export interface StoreHost {
  /** Called on use, never at import, so building an app needs no credentials. */
  db(): Firestore
  /** posts: one document per post, under its key. kinds: one document per member, the kinds their Pluma posts.
   * posting: one document per member, whether their Pluma posts at all ({ member, on, at }). */
  collections: { posts: string; kinds: string; posting: string }
  /** Whether this key is a member. A stranger reads nothing and changes nothing. */
  isMember(key: string): boolean
  /** 'any-member': any member may take a post down (an app whose members share the feed as equals). 'author': only its author. */
  removal: 'any-member' | 'author'
  /** Whether a member who never answered posts. false: their Pluma posts nothing until they say yes. */
  postingDefault: boolean
}

export interface PlumabookStore {
  writePost(p: Post): Promise<'written' | 'same' | 'refused-removed' | 'refused-not-yours'>
  listPosts(me: string, o?: { mine?: boolean; kind?: string; limit?: number; before?: string; beforeKey?: string }): Promise<Post[]>
  listAllPosts(me: string, since?: string): Promise<Post[]>
  readPost(me: string, key: string): Promise<Post | null>
  readPostAny(me: string, key: string): Promise<Post | null>
  removePost(me: string, key: string, now?: Date): Promise<'removed' | 'missing' | 'not-yours'>
  restorePost(me: string, key: string): Promise<'restored' | 'missing' | 'not-yours'>
  kindsFor(author: string): Promise<Record<string, boolean>>
  setKind(author: string, kind: string, on: boolean): Promise<void>
  /** Whether this member's Pluma posts at all; `at` is when they last answered, null when they never did. */
  postingFor(member: string): Promise<{ on: boolean; at: string | null }>
  /** Keep a member's yes or no to their Pluma posting, with its time. */
  setPosting(member: string, on: boolean, now?: Date): Promise<{ on: boolean; at: string }>
}

export type DiscussionPatch = { kind: 'react'; emoji: string; value: boolean; pluma?: boolean } | { kind: 'reply'; text: string; pluma?: boolean }

/** What the route handlers need beyond the store. */
export interface HandlerHost {
  store: PlumabookStore
  /** The member signed in on this request (the phone), or null. */
  sessionMember(): Promise<string | null>
  /** The member a machine's agent key acts as (their command line, their Pluma), or null. Never the session. */
  agentMember(req: Request): string | null
  /** The conversation under each post, kept by the app. */
  discussion: {
    /** The conversation under one post as it is stored, empty before anyone writes. No visibility check is needed here:
     * the doors check the post first (the engage door answers 404 for a post that is not there or was removed), and
     * the feed reads the conversation under a removed post too, for a Pluma's next run. */
    get(me: string, key: string): Promise<{ messages: { by: string; text: string; at: string }[]; reactions: { by: string; emoji: string }[] }>
    /** One change, recorded under `by` (a Pluma's own is `<member>:pluma`, flagged `pluma`). */
    patch(me: string, key: string, patch: DiscussionPatch, by?: string): Promise<unknown>
  }
  /** A short-lived read link for one stored file. */
  signedUrl(path: string): Promise<string>
  /** A signed PUT for one file of a post: { path, url, headers }, the path under `mediaPrefix`. Throws the app's refusals. */
  uploadTicket(input: { name?: unknown; type?: unknown; size?: unknown }): Promise<{ path: string; url: string; headers: Record<string, string> }>
  /** The paths a post names that were never uploaded, as problems ("<path> was not uploaded"). */
  missingMedia(media: Media[]): Promise<string[]>
  /** The storage folder every media path must sit under (the app's upload tickets give paths there). */
  mediaPrefix: string
  /** The emojis a Pluma may react with. */
  emojis: readonly string[]
  /** Where PLUMABOOK_DNC_HASHES is read; process.env when left out. */
  env?: Record<string, string | undefined>
  /** Which of the app's OWN errors are refusals whose words go back to the caller (its upload tickets, its discussion
   * store). This module's Refusal is always one; this ADDS to it. Left out, an app's refusal becomes an opaque 500. */
  isRefusal?(err: unknown): boolean
}
