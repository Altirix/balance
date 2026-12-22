import { useNavigate, useParams, useSearchParams } from '../../app/router';
import { LoadingScreen } from '../../components/LoadingScreen';
import { useAsyncEffect } from '../../components/useTask';
import { knowsGroup, openGroup } from '../../features/instance/device-groups';
import { t } from '../../i18n';

/** Where a notification opens (`/open/:groupId?to=…`): its group, then the screen it is about. */
export function OpenGroup() {
  const { groupId = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const to = params.get('to') ?? '/group';
  useAsyncEffect(async () => {
    const known = await knowsGroup(groupId);
    if (known) await openGroup(groupId);
    // One of the app's own paths only, never another site.
    await navigate(known && /^\/(?!\/)/.test(to) ? to : '/', { replace: true });
  }, [groupId, to]);
  return <LoadingScreen title={t.common.balance} text={t.common.loading} />;
}
