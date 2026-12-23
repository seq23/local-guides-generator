/**
 * THE switch for every path that would pass a family's request to a community, or sell
 * one: the confirmation link, the seat offer, the open round, the accept and pay links,
 * the listing checkout, the follow-up emails and the 15-minute job.
 *
 * OFF since 23 December 2026: the site says a request is not shared with any community.
 * Only an exact `true` turns it on; anything else (false, missing, 'yes', 1) is off.
 *
 * To turn it back on: revert the pull request that added this file. That restores the
 * sharing code path AND the pages, form words and privacy page that describe it; setting
 * SHARING to true on its own would make those pages false. Requests taken while it was
 * off are stored as 'received' and can never be routed afterwards.
 */
export const SHARING = false;

/** True only when a context was built with the switch exactly on. */
export const sharingOn = (ctx) => Boolean(ctx) && ctx.share === true;

/** Only tests pass `deps.share`; the deployed functions never do, so the constant decides. */
export const shareFrom = (deps) => (deps && 'share' in deps ? deps.share : SHARING) === true;
