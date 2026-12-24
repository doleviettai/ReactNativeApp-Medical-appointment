import { useWindowDimensions } from 'react-native';

import { WideBreakpoint } from '@/shared/theme/theme';

/** 1 column on phones, 2 on tablets / desktop web (replaces `md:grid-cols-2`). */
export function useColumns(): 1 | 2 {
  const { width } = useWindowDimensions();
  return width >= WideBreakpoint ? 2 : 1;
}
