import type { AppErrorCode } from '@/core/errors';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Notice } from '@/shared/ui/feedback';

/** Same red notice on every signed-out screen: what went wrong, then what to do. */
export function AuthError({ code }: { code: AppErrorCode | null }) {
  if (!code) return null;
  return (
    <Notice tone="danger" title={ERROR_MESSAGE[code].title}>
      {ERROR_MESSAGE[code].description}
    </Notice>
  );
}
