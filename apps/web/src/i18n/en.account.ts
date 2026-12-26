import { MEMBER_RESET_TIMED_WAIT_DAYS, MEMBER_RESET_VOTE_WAIT_HOURS } from '@balance/schema';

/**
 * Strings for accounts, member links, admins, claim links and resets (D52). Merged into `en` as
 * `account`. Honest wording: an account locks who can change a member, nothing more.
 */
export const account = {
  /** Under the More row (board More). */
  moreSub: 'Passkeys, add a device',
  intro:
    'An account locks your member in each group. Then only you can change your name and payment details. No email, no password: you sign in with a passkey.',
  unavailable: 'This server does not offer accounts.',
  unsupported: 'This browser cannot use passkeys. Try another browser or device.',
  offline: 'Connect to the internet to use your account.',
  copyFailed: 'Could not copy. Select the link and copy it.',
  toClaim: 'Go to your claim',
  create: {
    heading: 'Lock your member',
    label: 'Name for this passkey',
    submit: 'Create account with a passkey',
  },
  signIn: {
    heading: 'Already have an account?',
    submit: 'Sign in with a passkey',
    hint: 'On this device, or your phone via the browser',
  },
  pairExpired: 'This code ran out or was used. Make a new one on your other device.',
  recover: {
    openHint: '25 letters and numbers',
    hint: 'The 25 letters and numbers you saved when you made the account.',
    submit: 'Sign in with the code',
    wrong: 'That code is not right.',
  },
  recovery: {
    intro: 'It is the only way back in if you lose every passkey.',
    once: 'You will not see it again. Each code works once.',
    copy: 'Copy code',
    copied: 'Copied',
    save: 'Save to device',
    fileName: 'balance-recovery-code.txt',
    saved: 'I saved it',
    renewHint: 'The old code stops working',
    renew: 'Make a new recovery code',
  },
  passkeys: {
    heading: 'Passkeys',
    added: (on: string) => `added ${on}`,
    lastUsed: (on: string) => `last used ${on}`,
    add: 'Add a passkey',
    removeLabel: (label: string) => `Remove the passkey ${label}`,
    last: 'You cannot remove your last passkey.',
  },
  device: {
    show: 'Show a code',
    showHintSignedIn: 'The other device scans it, or types its code',
    showHintSignedOut: 'Scan it with a device that is signed in',
    scanHintSignedIn: 'The other device shows it under Your account',
    scanHintSignedOut: 'From a device that is signed in',
    showPairHint:
      'On the new device: Your account › Scan a code, then scan this or type the code. Then add a passkey there.',
    showDeviceHint:
      'On a device that is signed in: Your account › Scan a code, then scan this or type the code.',
    left: (time: string) => `Works once · ${time} left`,
    expired: 'This code ran out.',
    titleSignedIn: 'Code for the new device',
    titleSignedOut: 'Code for a signed-in device',
    copy: 'Copy code',
    copied: 'Code copied.',
    copyFailed: 'Could not copy. Type the code instead.',
    newCode: 'New code',
    qrLabel: 'QR code to sign in on another device',
    scanInstead: 'Scan a code instead',
    scanOtherInstead: 'Scan the other device instead',
    showInstead: 'Show a code instead',
    waiting: 'Waiting for your other device',
  },
  scan: {
    hint: 'Point the camera at the code on your other device.',
    looking: 'Looking for a code',
    noCamera: 'This browser cannot scan here. Type the code instead.',
    typeIt: 'Or type it',
    code: 'Code',
    placeholder: 'e.g. 4F7K-9TQ2',
    wrongCode: 'That is not a sign-in code. It has 8 letters and numbers.',
  },
  /** The digits both devices show once a device code is approved (Fable review, A3). */
  check: {
    heading: 'Same on both screens?',
    approved: 'The new device must show',
    same: 'Yes, the same',
    differ: 'No, they differ',
    declined: 'This device did not sign in.',
  },
  approve: {
    heading: 'Sign in a new device?',
    code: 'Code on that screen',
    device: 'Says it is',
    check:
      'Check the code matches the new device. Only approve one you are holding: it gets your account and can change your locked members.',
    yes: 'Sign it in',
    no: 'No, it’s not mine',
    done: (label: string) => `${label} is approved.`,
    gone: 'This code ran out or was used. Ask the new device for a new one.',
  },
  /** SSO sign-in (D57). `name` is the provider's name from the server (SSO_NAME). */
  sso: {
    heading: (name: string) => `Use ${name}`,
    hint: 'Signs you in, or makes your account the first time.',
    intro: (name: string) =>
      `An account locks your member in each group. Then only you can change your name and payment details. This server signs you in with ${name}.`,
    submit: (name: string) => `Continue with ${name}`,
    createHeading: (name: string) => `No ${name}? Lock your member`,
    olderHeading: (name: string) => `Account made before ${name}?`,
    section: 'Single sign-on',
    linked: (on: string, used: string) => `linked ${on} · last used ${used}`,
    link: (name: string) => `Link ${name}`,
    unlinkLabel: (name: string) => `Unlink ${name}`,
    addPasskeyToo: 'Add an app passkey too',
    linkOnly: (name: string) =>
      `This server now signs in with ${name} only. Link it to keep your account. Until then your members stay locked, and no one else can change them.`,
    move: {
      heading: (name: string) => `Use ${name} only`,
      hint: (name: string) =>
        `Removes this account's app passkeys and recovery code. You then sign in with ${name} on every device.`,
      submit: (name: string) => `Move to ${name} only`,
      what: (passkeys: number, recovery: boolean) =>
        [
          passkeys === 0 ? null : passkeys === 1 ? '1 passkey' : `${passkeys} passkeys`,
          recovery ? 'your recovery code' : null,
        ]
          .filter((part) => part !== null)
          .join(' and '),
      next: (name: string) =>
        `Next time, sign in with ${name}. Devices signed in now stay signed in.`,
      back: (name: string) =>
        `If you lose your ${name} account, the person who runs ${name} gets you back in.`,
      keep: 'Keep them',
      yes: 'Remove them',
      done: (name: string) => `You now sign in with ${name} only.`,
    },
    /** What `/account?sso=<result>` says when the browser comes back from the provider. */
    results: {
      signed_in: (name: string) => `Signed in with ${name}.`,
      created: (name: string) => `Your account is ready. You sign in with ${name}.`,
      linked: (name: string) => `${name} is linked. It signs you in from now on.`,
      no_account: (name: string) =>
        `You have no account here yet. Continue with ${name} to make one. If you made one before ${name}, sign in with it below and link ${name}.`,
      cancelled: (name: string) => `The sign-in at ${name} was stopped. Try again.`,
      not_allowed: (name: string) =>
        `${name} did not sign you in. Your account there is not allowed on this server. Ask the person who runs it.`,
      in_use: (name: string) => `That ${name} account is linked to another Balance account.`,
      already_linked: (name: string) => `This account is linked to another ${name} account.`,
      expired: () => 'The sign-in took too long. Try again.',
      unavailable: (name: string) => `${name} cannot be reached. Try again later.`,
      failed: (name: string) => `${name} did not sign you in. Try again.`,
    },
    unlinked: (name: string) => `${name} is unlinked.`,
    lastWayIn: 'Add a passkey first: an account keeps at least one way to sign in.',
    only: 'This server signs in with single sign-on. Use that button instead.',
    unavailable: 'Single sign-on cannot be reached. Try again later.',
  },
  signOut: 'Sign out on this device',
  thisAccount: 'This account',
  remove: {
    sub: 'Members stay, but are no longer locked',
    hint: 'Your members stay in their groups but are no longer locked. This cannot be undone.',
    confirm: 'Delete your account? Anyone with a group link can then change your members again.',
    yes: 'Delete it',
  },
  errors: {
    cancelled: 'The passkey prompt was closed. Try again.',
    passkey: 'The passkey did not work. Try again.',
    session: 'You were signed out. Sign in again.',
    groupNeeded: 'Open the link of a group on this device first, then create your account.',
    busy: 'Too many tries. Wait a few minutes and try again.',
    failed: 'That did not work. Try again.',
  },
  member: {
    heading: 'Account',
    /** The status row of the Account card: label, and what it means. */
    status: {
      free: ['Not linked', 'Anyone with the group link can change this member'],
      freeSelf: ['Not linked', 'Link your account to lock your name and payment details'],
      mine: ['Linked to your account', 'Only you can change this member'],
      other: ['Linked to an account', 'Only that person can change this member'],
    },
    other: 'Linked to an account. Only that person can change this member.',
    admin: 'Group admin',
    link: 'Link to my account',
    linkSignIn: 'Sign in or create an account',
    needClaim: 'This group has an admin. Ask an admin for a claim link for this member.',
    alreadyLinked: 'Your account is already linked to another member of this group.',
    unlink: 'Unlink from my account',
    unlinkConfirm: 'Unlink? Anyone with the group link can then change this member again.',
    claimLink: 'Make a claim link',
    claimHint:
      'Send this link only to this person. It works once, for 7 days, and only for this member.',
    claimCopy: 'Copy claim link',
    makeAdmin: 'Make admin',
    leaveAdmin: 'Stop being an admin',
    lastAdmin: 'Make another member an admin first.',
  },
  reset: {
    heading: 'Reset',
    intro:
      'If this person lost their account, other members can reset the link. A reset clears the payment details.',
    start: 'Start a reset',
    startConfirm:
      'Start a reset? The owner can cancel it. When it ends, the member is unlinked and the payment details are cleared.',
    votes: (have: number, need: number) => `${have} of ${need} votes.`,
    voteWait: `When enough linked members vote, the owner has ${MEMBER_RESET_VOTE_WAIT_HOURS} hours to cancel.`,
    timed: `Too few linked members to vote. The reset ends after ${MEMBER_RESET_TIMED_WAIT_DAYS} days unless the owner cancels.`,
    due: (on: string) => `It ends ${on} unless the owner cancels.`,
    vote: 'Vote to reset',
    voted: 'You voted.',
    cancel: 'Cancel the reset',
    mineWarning: 'Someone started a reset of your member. Cancel it if you did not ask for it.',
    errors: {
      reset_exists: 'A reset of this member is already running.',
      not_voter: 'Only another linked member, signed in, can vote.',
      voted: 'You voted already.',
      not_owner: 'Only the owner of this member can do this.',
    },
  },
  claim: {
    heading: (name: string) => `You were invited as ${name}`,
    hint: 'Claim this member to lock your name and payment details to your account.',
    unknown: 'You opened a claim link for a member of this group.',
    signIn: 'Sign in or create an account first',
    submit: 'Claim this member',
    done: (name: string) => `${name} is now linked to your account.`,
    refused:
      'This claim link does not work. It may be used or out of date. Ask an admin for a new one.',
  },
  log: {
    heading: 'Account activity',
    show: 'Show account activity',
    empty: 'No account activity yet.',
    failed: 'Could not load the account activity.',
    kinds: {
      linked: (who: string, member: string) => `${who} linked ${member} to an account.`,
      unlinked: (who: string, member: string) => `${who} unlinked ${member}.`,
      claim_link: (who: string, member: string) => `${who} made a claim link for ${member}.`,
      admin_added: (who: string, member: string) => `${who} made ${member} an admin.`,
      admin_left: (who: string, member: string) => `${member} stopped being an admin.`,
      reset_started: (who: string, member: string) => `${who} started a reset of ${member}.`,
      reset_voted: (who: string, member: string) => `${who} voted to reset ${member}.`,
      reset_cancelled: (who: string, member: string) => `${who} cancelled the reset of ${member}.`,
      reset_done: (who: string, member: string) =>
        `The reset of ${member} ended. Its payment details were cleared.`,
    },
  },
} as const;
