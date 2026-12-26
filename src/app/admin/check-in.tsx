import { useState } from 'react';

import { feeLeft } from '@/core/domain/payment-rules';
import type { AppointmentView } from '@/core/domain/types';
import { useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { CollectDialog } from '@/features/billing/ui/money-dialogs';
import { CheckInScreen } from '@/features/check-in/ui/check-in-screen';

/** Reception desk with fee collection. */
export default function AdminCheckInScreen() {
  const { data } = useAdminSnapshot();
  const [collecting, setCollecting] = useState<AppointmentView | null>(null);
  return (
    <>
      <CheckInScreen onCollect={data ? setCollecting : undefined} />
      {collecting && data ? (
        <CollectDialog
          target={{ view: collecting, amount: feeLeft(collecting, data.payments) }}
          onClose={() => setCollecting(null)}
        />
      ) : null}
    </>
  );
}
