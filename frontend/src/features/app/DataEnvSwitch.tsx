import { Eye, Radio } from 'lucide-react';
import { LensSwitcher } from '@/features/builder/LensSwitcher';
import { cn } from '@/lib/utils';
import type { DataEnv } from './api';

/** CAPABILITIES-PLAN CB6: Preview is what people made trying the preview (the owner included); Live is the published
 * project's. Until it's published, everything is in Preview, so that's where the panel opens. The same lens switcher
 * as the builder's views. */
export function DataEnvSwitch({
  env,
  onChange,
  className,
}: {
  env: DataEnv;
  onChange: (env: DataEnv) => void;
  className?: string;
}) {
  return (
    <LensSwitcher
      label="Which data"
      value={env}
      onSelect={onChange}
      className={cn('ml-auto self-center', className)}
      items={[
        { value: 'preview', label: 'Preview', hint: 'Preview', Icon: Eye },
        { value: 'live', label: 'Live', hint: 'Live', Icon: Radio },
      ]}
    />
  );
}
