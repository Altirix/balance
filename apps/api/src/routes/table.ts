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
  RemovePinRequest,
  RotateLinkRequest,
  SetPinRequest,
  SignInRequest,
  StartDeviceCodeRequest,
  StartPairRequest,
  StartSsoRequest,
  UnlockRequest,
} from '@balance/schema';
import { SSO_CALLBACK_PATH } from '../accounts/sso/config';
import { route, type Api, type Route } from '../http/route';
import * as account from './accounts';
import * as sso from './account-sso';
import { download, upload } from './attachments';
import { pull, push, PushEnvelope, stream } from './events';
import { removeGroupPin, rotateLink, setPin, unlock } from './group-security';
import { createGroup, deleteGroup, demoLink, instance, keep, readGroup } from './groups';
import { memberAction, securityLog } from './member-links';
import { rates } from './rates';
import { readScan, scanOn, scanStatus, startScan } from './scan';

/*
 * Every route of the API, under `/v1`: who may call it, its budget, and its body or query.
 * `app.ts` wires each row as: `when` (else 404), the gate of `access`, the demo refusal, the
 * budget, the body or query check, then `run`. The access test walks this table.
 */

const accounts = (api: Api) => api.passkey !== null;
const ssoOn = (api: Api) => api.passkey !== null && api.sso !== null;
const files = (api: Api) => api.storage !== null;
const demoOn = (api: Api) => api.demo?.enabled() === true;
const empty = z.unknown();

const member = (action: Parameters<typeof memberAction>[0], access: Route['access']) =>
  route({
    method: 'POST',
    path: `/groups/:id/members/:memberId/${action}`,
    access,
    demoRefused: true,
    rate: 'push',
    run: memberAction(action),
  });

export const ROUTES: readonly Route[] = [
  // Public: no credentials.
  route({
    method: 'GET',
    path: '/healthz',
    access: 'public',
    run: (c, api) => c.json({ status: 'ok', version: api.version }),
  }),
  route({ method: 'GET', path: '/instance', access: 'public', run: instance }),
  route({
    method: 'GET',
    path: '/rates',
    access: 'public',
    rate: 'rates',
    query: RatesQuery,
    run: rates,
  }),
  route({ method: 'GET', path: '/scan/status', access: 'public', rate: 'rates', run: scanStatus }),
  route({
    method: 'GET',
    path: '/demo',
    access: 'demo',
    when: demoOn,
    rate: 'rates',
    run: demoLink,
  }),
  route({ method: 'POST', path: '/groups', access: 'group-create', run: createGroup }),

  // A group: its token, and the PIN grant when it has a PIN.
  route({
    method: 'POST',
    path: '/groups/:id/unlock',
    access: 'group-token',
    rate: 'unlock',
    body: UnlockRequest,
    secret: true,
    run: unlock,
  }),
  route({
    method: 'GET',
    path: '/groups/:id',
    access: 'group-grant',
    rate: 'pull',
    run: readGroup,
  }),
  route({
    method: 'POST',
    path: '/groups/:id/events',
    access: 'group-grant',
    rate: 'push',
    body: PushEnvelope,
    run: push,
  }),
  route({
    method: 'GET',
    path: '/groups/:id/events',
    access: 'group-grant',
    rate: 'pull',
    query: PullQuery,
    run: pull,
  }),
  route({ method: 'GET', path: '/groups/:id/stream', access: 'group-grant', run: stream }),
  route({
    method: 'GET',
    path: '/groups/:id/security-log',
    access: 'group-grant',
    rate: 'pull',
    run: securityLog,
  }),
  route({
    method: 'POST',
    path: '/groups/:id/pin',
    access: 'group-grant',
    demoRefused: true,
    rate: 'push',
    body: SetPinRequest,
    secret: true,
    run: setPin,
  }),
  route({
    method: 'POST',
    path: '/groups/:id/pin/remove',
    access: 'group-grant',
    demoRefused: true,
    rate: 'push',
    body: RemovePinRequest,
    secret: true,
    run: removeGroupPin,
  }),
  route({
    method: 'POST',
    path: '/groups/:id/link',
    access: 'group-grant',
    demoRefused: true,
    rate: 'push',
    body: RotateLinkRequest,
    secret: true,
    run: rotateLink,
  }),
  route({
    method: 'POST',
    path: '/groups/:id/delete',
    access: 'group-grant',
    demoRefused: true,
    rate: 'groupDelete',
    body: DeleteGroupRequest,
    run: deleteGroup,
  }),
  route({
    method: 'POST',
    path: '/groups/:id/keep',
    access: 'group-grant',
    rate: 'push',
    run: keep,
  }),
  // The scan takes its own IP budget in the handler, first of its checks.
  route({
    method: 'POST',
    path: '/groups/:id/scan',
    access: 'group-grant',
    when: scanOn,
    demoRefused: true,
    body: 'raw',
    run: startScan,
  }),
  route({
    method: 'GET',
    path: '/groups/:id/scan/:jobId',
    access: 'group-grant',
    when: scanOn,
    rate: 'pull',
    run: readScan,
  }),
  route({
    method: 'PUT',
    path: '/groups/:id/attachments/:attachmentId',
    access: 'group-grant',
    when: files,
    demoRefused: true,
    rate: 'upload',
    body: 'raw',
    run: upload,
  }),
  route({
    method: 'GET',
    path: '/groups/:id/attachments/:attachmentId',
    access: 'group-grant',
    when: files,
    rate: 'download',
    run: download,
  }),
  // Member links (D52). Any link holder may start a reset; the rest need the account too.
  member('reset', 'group-grant'),
  member('link', 'group-grant-session'),
  member('unlink', 'group-grant-session'),
  member('claim-link', 'group-grant-session'),
  member('admin', 'group-grant-session'),
  member('admin/leave', 'group-grant-session'),
  member('reset/vote', 'group-grant-session'),
  member('reset/cancel', 'group-grant-session'),

  // Accounts (D52, D57), when `PASSKEY_ORIGIN` is set. Every body holds a session or a code.
  ...[
    route({
      method: 'POST',
      path: '/accounts/options/create',
      access: 'public',
      rate: 'account',
      body: account.CreateOptionsRequest,
      run: account.createOptions,
    }),
    route({
      method: 'POST',
      path: '/accounts',
      access: 'public',
      rate: 'account',
      body: CreateAccountRequest,
      run: account.create,
    }),
    route({
      method: 'POST',
      path: '/accounts/options/sign-in',
      access: 'public',
      rate: 'account',
      body: empty,
      run: account.signInOptions,
    }),
    route({
      method: 'POST',
      path: '/accounts/sign-in',
      access: 'public',
      rate: 'account',
      body: SignInRequest,
      run: account.signIn,
    }),
    route({
      method: 'POST',
      path: '/accounts/recover',
      access: 'public',
      rate: 'account',
      body: RecoverAccountRequest,
      run: account.recover,
    }),
    route({
      method: 'POST',
      path: '/accounts/pair',
      access: 'public',
      rate: 'account',
      body: ClaimPairRequest,
      run: account.pair,
    }),
    route({
      method: 'POST',
      path: '/accounts/device-code',
      access: 'public',
      rate: 'account',
      body: StartDeviceCodeRequest,
      run: account.startDeviceCode,
    }),
    route({
      method: 'POST',
      path: '/accounts/device-code/claim',
      access: 'public',
      rate: 'devicePoll',
      body: ClaimDeviceCodeRequest,
      run: account.claimDevice,
    }),
    route({ method: 'GET', path: '/accounts/me', access: 'account-any-session', run: account.me }),
    route({
      method: 'POST',
      path: '/accounts/me/sign-out',
      access: 'account-any-session',
      body: empty,
      run: account.signOut,
    }),
    route({
      method: 'POST',
      path: '/accounts/me/delete',
      access: 'account-any-session',
      body: empty,
      run: account.deleteMe,
    }),
    route({
      method: 'POST',
      path: '/accounts/me/options/passkey',
      access: 'account-session',
      body: empty,
      run: account.passkeyOptions,
    }),
    route({
      method: 'POST',
      path: '/accounts/me/passkeys',
      access: 'account-session',
      body: AddPasskeyRequest,
      run: account.addPasskey,
    }),
    route({
      method: 'POST',
      path: '/accounts/me/passkeys/:passkeyId/remove',
      access: 'account-session',
      body: empty,
      run: account.removePasskey,
    }),
    route({
      method: 'POST',
      path: '/accounts/me/recovery',
      access: 'account-session',
      body: NewRecoveryCodeRequest,
      run: account.newRecovery,
    }),
    route({
      method: 'POST',
      path: '/accounts/me/pair',
      access: 'account-session',
      body: StartPairRequest,
      run: account.startPair,
    }),
    route({
      method: 'POST',
      path: '/accounts/me/device-code/peek',
      access: 'account-session',
      body: ApproveDeviceCodeRequest,
      run: account.peekDevice,
    }),
    route({
      method: 'POST',
      path: '/accounts/me/device-code/approve',
      access: 'account-session',
      body: ApproveDeviceCodeRequest,
      run: account.approveDevice,
    }),
  ].map((row) => ({ ...row, when: accounts, secret: true as const })),
  ...[
    route({
      method: 'POST',
      path: '/accounts/sso/start',
      access: 'public',
      rate: 'account',
      body: StartSsoRequest,
      run: sso.ssoStart,
    }),
    route({
      method: 'GET',
      path: SSO_CALLBACK_PATH.replace(/^\/v1/, ''),
      access: 'public',
      rate: 'account',
      run: sso.ssoCallback,
    }),
    route({
      method: 'POST',
      path: '/accounts/me/sso/start',
      access: 'account-any-session',
      body: empty,
      run: sso.ssoStartLink,
    }),
    route({
      method: 'POST',
      path: '/accounts/me/sso/unlink',
      access: 'account-session',
      body: empty,
      run: sso.ssoUnlink,
    }),
    route({
      method: 'POST',
      path: '/accounts/me/sso/move',
      access: 'account-session',
      body: empty,
      run: sso.ssoMove,
    }),
  ].map((row) => ({ ...row, when: ssoOn, secret: true as const })),
];
