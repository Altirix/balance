import { describe, expect, it } from 'vitest';
import { MemberLinksResponse } from '@balance/schema';
import { lockedForMe, memberAccountView } from '../src/features/account/links';
import {
  buildClaimLink,
  consumePairCode,
  parseClaim,
  pendingPair,
  PENDING_PAIR_KEY,
} from '../src/features/account/pending';
import { codeLink } from '../src/features/account/account';
import { parseGroupLink } from '../src/app/link-token';
import { getDb } from '../src/db/schema';

const GROUP = '0190a4b2-7c3d-7e4f-8a1b-2c3d4e5f6a7b';
const ANA = '0190a4b2-7c3d-7e4f-8a1b-2c3d4e5f6a01';
const BEN = '0190a4b2-7c3d-7e4f-8a1b-2c3d4e5f6a02';
const CODE = 'k3Jx9Qw2_Lm-Zt8Rb4VnYA';

function links(input: {
  linked?: string[];
  acting?: string | null;
  admins?: string[];
}): MemberLinksResponse {
  return MemberLinksResponse.parse({
    member_links: (input.linked ?? []).map((id) => ({ member_id: id, linked_on: '2026-12-01' })),
    acting_member_id: input.acting ?? null,
    admins: input.admins ?? [],
  });
}

describe('memberAccountView (D52)', () => {
  it('offers the first link of a group with no admin to this device only', () => {
    const state = links({});
    expect(memberAccountView(state, ANA, true, true).offers.link).toBe(true);
    expect(memberAccountView(state, BEN, false, true).offers.link).toBe(false);
    expect(memberAccountView(state, ANA, true, false).offers).toMatchObject({
      link: false,
      signIn: true,
    });
  });

  it('asks for a claim link once the group has an admin', () => {
    const view = memberAccountView(links({ linked: [BEN], admins: [BEN] }), ANA, true, true);
    expect(view.needClaim).toBe(true);
    expect(view.offers.link).toBe(false);
  });

  it('lets an admin make claim links and admins, never edit a claimed member', () => {
    const state = links({ linked: [ANA, BEN], acting: ANA, admins: [ANA] });
    expect(memberAccountView(state, BEN, false, true).offers).toMatchObject({
      claimLink: false,
      makeAdmin: true,
      unlink: false,
    });
    expect(memberAccountView(state, ANA, true, true).offers).toMatchObject({
      leaveAdmin: true,
      unlink: true,
    });
    const free = '0190a4b2-7c3d-7e4f-8a1b-2c3d4e5f6a03';
    expect(memberAccountView(state, free, false, true).offers.claimLink).toBe(true);
  });

  it('locks a member linked to another account only', () => {
    const state = links({ linked: [ANA, BEN], acting: ANA });
    expect(lockedForMe(state, BEN)).toBe(true);
    expect(lockedForMe(state, ANA)).toBe(false);
    expect(lockedForMe(links({}), BEN)).toBe(false);
  });
});

describe('claim and pairing links (D52)', () => {
  it('a claim link is a working group link with the claim in the fragment', () => {
    const link = buildClaimLink(
      { groupId: GROUP, token: CODE, memberId: ANA, code: CODE },
      'https://balance.test',
    );
    expect(parseGroupLink(link)).toEqual({ token: CODE, groupId: GROUP });
    expect(parseClaim(new URL(link).hash)).toEqual({ groupId: GROUP, memberId: ANA, code: CODE });
  });

  it('ignores a claim with a bad member or code', () => {
    expect(parseClaim(`#t=${CODE}&g=${GROUP}&c=${CODE}&m=nope`)).toBeNull();
    expect(parseClaim(`#t=${CODE}&g=${GROUP}&c=short&m=${ANA}`)).toBeNull();
  });

  it('keeps a pairing code and strips it from the address bar', async () => {
    const link = codeLink('pair', CODE, 'https://balance.test');
    window.history.replaceState(null, '', `/account${new URL(link).hash}`);
    await consumePairCode();
    expect(window.location.hash).toBe('');
    expect(pendingPair.get()).toBe(CODE);
    expect((await getDb().meta.get(PENDING_PAIR_KEY))?.value).toBe(CODE);
    await getDb().meta.delete(PENDING_PAIR_KEY);
    pendingPair.set(null);
  });
});
