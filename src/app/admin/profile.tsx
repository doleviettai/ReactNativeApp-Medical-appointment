import { useSession } from '@/shared/session/session';
import { ProfilePanel } from '@/features/profile/ui/profile-panel';
import { Screen } from '@/shared/ui/screen';

/** Web: /admin/profile (security / MFA settings are not ported). */
export default function AdminProfileScreen() {
  const { user, signOut } = useSession();
  if (!user) return null;
  return (
    <Screen scroll>
      <ProfilePanel userId={user.id} onSignOut={signOut} statistics={[]} />
    </Screen>
  );
}
