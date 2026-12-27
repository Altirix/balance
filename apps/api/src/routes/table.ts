import { z } from 'zod/mini';
import {
  AddPasskeyRequest,
  ApproveDeviceCodeRequest,
  ClaimDeviceCodeRequest,
  ClaimPairRequest,
  CreateAccountRequest,
  DeleteGroupRequest,
  NewRecoveryCodeRequest,
  PullQuery,
  RatesQuery,
  RecoverAccountRequest,
  RemindRequest,
  RemovePinRequest,
  RemovePushRequest,
  RotateLinkRequest,
  ScanNamesRequest,
  SetPinRequest,
  SignInRequest,
  StartDeviceCodeRequest,
  StartPairRequest,
  StartSsoRequest,
  SubscribePushRequest,
  UnlockRequest,
} from '@balance/schema';
import { SSO_CALLBACK_PATH } from '../accounts/sso/config';
import { route, type Api, type Route } from '../http/route';
import * as account from './accounts';
import { download, upload } from './attachments';
import { pull, push, PushEnvelope, stream } from './events';
import { removeGroupPin, rotateLink, setPin, unlock } from './group-security';
import {
  createGroup,
  deleteGroup,
  demoLink,
  instance,
  keep,
  memberAction,
  readGroup,
  securityLog,
} from './groups';
import { pushStatus, remind, removePush, subscribePush } from './push';
import { rates } from './rates';
import { nameItems, readScan, scanOn, scanStatus, startScan } from './scan';

/** Every `/v1` route; the access test walks this table. */

const accounts = (api: Api) => api.passkey !== null;
const ssoOn = (api: Api) => api.passkey !== null && api.sso !== null;
const files = (api: Api) => api.storage !== null;
const pushOn = (api: Api) => api.push;
const demoOn = (api: Api) => api.demo?.enabled() === true;
const empty = { body: z.unknown() };
const grant = 'group-grant';
/** Changes the demo group must not take (D36), under the push budget. */
const guarded = { demoRefused: true, rate: 'push' } as const;

const member = (action: Parameters<typeof memberAction>[0], access: Route['access']) =>
  route(`POST /groups/:id/members/:memberId/${action}`, access, memberAction(action), guarded);

export const ROUTES: readonly Route[] = [
  route('GET /healthz', 'public', (c, api) => c.json({ status: 'ok', version: api.version })),
  route('GET /instance', 'public', instance),
  route('GET /rates', 'public', rates, { rate: 'rates', query: RatesQuery }),
  route('GET /scan/status', 'public', scanStatus, { rate: 'rates' }),
  route('GET /demo', 'demo', demoLink, { when: demoOn, rate: 'rates' }),
  route('POST /groups', 'group-create', createGroup),

  route('POST /groups/:id/unlock', 'group-token', unlock, { rate: 'unlock', body: UnlockRequest }),
  route('GET /groups/:id', grant, readGroup, { rate: 'pull' }),
  route('POST /groups/:id/events', grant, push, { rate: 'push', body: PushEnvelope, issues: true }),
  route('GET /groups/:id/events', grant, pull, { rate: 'pull', query: PullQuery }),
  route('GET /groups/:id/stream', grant, stream),
  route('GET /groups/:id/security-log', grant, securityLog, { rate: 'pull' }),
  route('POST /groups/:id/pin', grant, setPin, { ...guarded, body: SetPinRequest }),
  route('POST /groups/:id/pin/remove', grant, removeGroupPin, {
    ...guarded,
    body: RemovePinRequest,
  }),
  route('POST /groups/:id/link', grant, rotateLink, { ...guarded, body: RotateLinkRequest }),
  route('POST /groups/:id/delete', grant, deleteGroup, {
    demoRefused: true,
    rate: 'groupDelete',
    body: DeleteGroupRequest,
    issues: true,
  }),
  route('POST /groups/:id/keep', grant, keep, { rate: 'push' }),
  // The scan takes its own IP budget in the handler, first of its checks.
  route('POST /groups/:id/scan', grant, startScan, {
    when: scanOn,
    demoRefused: true,
    body: 'raw',
  }),
  // The handler also takes the budgets of a scan of one photo, once the body is read.
  route('POST /groups/:id/scan/names', grant, nameItems, {
    ...guarded,
    when: scanOn,
    body: ScanNamesRequest,
  }),
  route('GET /groups/:id/scan/:jobId', grant, readScan, { when: scanOn, rate: 'pull' }),
  route('PUT /groups/:id/attachments/:attachmentId', grant, upload, {
    when: files,
    demoRefused: true,
    rate: 'upload',
    body: 'raw',
  }),
  route('GET /groups/:id/attachments/:attachmentId', grant, download, {
    when: files,
    rate: 'download',
  }),
  // Push notifications and reminders to pay (D61).
  route('GET /groups/:id/push', grant, pushStatus, { when: pushOn, rate: 'pull' }),
  route('POST /groups/:id/push', grant, subscribePush, {
    ...guarded,
    when: pushOn,
    body: SubscribePushRequest,
  }),
  route('POST /groups/:id/push/remove', grant, removePush, {
    when: pushOn,
    rate: 'push',
    body: RemovePushRequest,
  }),
  route('POST /groups/:id/members/:memberId/remind', grant, remind, {
    ...guarded,
    when: pushOn,
    body: RemindRequest,
  }),
  // Member links (D52). Any link holder may start a reset; the rest need the account too.
  member('reset', grant),
  member('link', 'group-grant-session'),
  member('unlink', 'group-grant-session'),
  member('claim-link', 'group-grant-session'),
  member('admin', 'group-grant-session'),
  member('admin/leave', 'group-grant-session'),
  member('reset/vote', 'group-grant-session'),
  member('reset/cancel', 'group-grant-session'),

  // Accounts (D52, D57), when `PASSKEY_ORIGIN` is set.
  ...[
    route('POST /accounts/options/create', 'public', account.createOptions, {
      rate: 'account',
      body: account.CreateOptionsRequest,
    }),
    route('POST /accounts', 'public', account.create, {
      rate: 'account',
      body: CreateAccountRequest,
    }),
    route('POST /accounts/options/sign-in', 'public', account.signInOptions, {
      rate: 'account',
      ...empty,
    }),
    route('POST /accounts/sign-in', 'public', account.signIn, {
      rate: 'account',
      body: SignInRequest,
    }),
    route('POST /accounts/recover', 'public', account.recover, {
      rate: 'account',
      body: RecoverAccountRequest,
    }),
    route('POST /accounts/pair', 'public', account.pair, {
      rate: 'account',
      body: ClaimPairRequest,
    }),
    route('POST /accounts/device-code', 'public', account.startDeviceCode, {
      rate: 'account',
      body: StartDeviceCodeRequest,
    }),
    route('POST /accounts/device-code/claim', 'public', account.claimDevice, {
      rate: 'devicePoll',
      body: ClaimDeviceCodeRequest,
    }),
    route('GET /accounts/me', 'account-any-session', account.me),
    route('POST /accounts/me/sign-out', 'account-any-session', account.signOut, empty),
    route('POST /accounts/me/delete', 'account-any-session', account.deleteMe, empty),
    route('POST /accounts/me/options/passkey', 'account-session', account.passkeyOptions, empty),
    route('POST /accounts/me/passkeys', 'account-session', account.addPasskey, {
      body: AddPasskeyRequest,
    }),
    route(
      'POST /accounts/me/passkeys/:passkeyId/remove',
      'account-session',
      account.removePasskey,
      empty,
    ),
    route('POST /accounts/me/recovery', 'account-session', account.newRecovery, {
      body: NewRecoveryCodeRequest,
    }),
    route('POST /accounts/me/pair', 'account-session', account.startPair, {
      body: StartPairRequest,
    }),
    route('POST /accounts/me/device-code/peek', 'account-session', account.peekDevice, {
      body: ApproveDeviceCodeRequest,
    }),
    route('POST /accounts/me/device-code/approve', 'account-session', account.approveDevice, {
      body: ApproveDeviceCodeRequest,
    }),
  ].map((row) => ({ ...row, when: accounts })),
  ...[
    route('POST /accounts/sso/start', 'public', account.ssoStart, {
      rate: 'account',
      body: StartSsoRequest,
    }),
    route(`GET /${SSO_CALLBACK_PATH.replace(/^\/v1\//, '')}`, 'public', account.ssoCallback, {
      rate: 'account',
    }),
    route('POST /accounts/me/sso/start', 'account-any-session', account.ssoStartLink, empty),
    route('POST /accounts/me/sso/unlink', 'account-session', account.ssoUnlink, empty),
    route('POST /accounts/me/sso/move', 'account-session', account.ssoMove, empty),
  ].map((row) => ({ ...row, when: ssoOn })),
];
