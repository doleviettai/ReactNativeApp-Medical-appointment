import type { Appointment } from '@/core/domain/types';
import { priorityLabel } from '@/shared/i18n/vi';
import { Chip } from '@/shared/ui/chip';

/** "Cấp cứu" / "Ưu tiên · Thai phụ"; renders nothing for the usual order. */
export function PriorityBadge({ appointment: a }: { appointment: Pick<Appointment, 'priority' | 'priority_reason'> }) {
  if (!a.priority || a.priority === 'normal') return null;
  return <Chip label={priorityLabel(a.priority, a.priority_reason ?? '')} tone={a.priority === 'emergency' ? 'danger' : 'warning'} />;
}
