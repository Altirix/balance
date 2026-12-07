import { DemoResponse, InstanceResponse } from '@balance/schema';
import { ApiError, errorCode, send } from './client';

/**
 * `GET /v1/instance`: public settings of this server (who may create a group). No token. Throws
 * `ApiError` when there is no answer, or the answer is not the expected shape (an older server
 * has no such route and answers 404).
 */
export async function getInstance(signal?: AbortSignal): Promise<InstanceResponse> {
  const { status, ok, json } = await send('/instance', signal ? { signal } : {});
  if (!ok) throw new ApiError('http', status, errorCode(json));
  const parsed = InstanceResponse.safeParse(json);
  if (!parsed.success) throw new ApiError('response', status, 'invalid_response');
  return parsed.data;
}

/**
 * `GET /v1/demo`: the link of the public demo group (D36). No token: the demo group is public.
 * Throws `ApiError`: 404 when the server does not offer it, or on no answer or a wrong shape.
 */
export async function getDemo(signal?: AbortSignal): Promise<DemoResponse> {
  const { status, ok, json } = await send('/demo', signal ? { signal } : {});
  if (!ok) throw new ApiError('http', status, errorCode(json));
  const parsed = DemoResponse.safeParse(json);
  if (!parsed.success) throw new ApiError('response', status, 'invalid_response');
  return parsed.data;
}
