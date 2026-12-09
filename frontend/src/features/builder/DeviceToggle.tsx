import { Monitor, Smartphone, Tablet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { PreviewDevice } from '@/features/preview/preview-types';

const DEVICES: { value: PreviewDevice; label: string; Icon: typeof Monitor }[] = [
  { value: 'desktop', label: 'Desktop', Icon: Monitor },
  { value: 'tablet', label: 'Tablet', Icon: Tablet },
  { value: 'mobile', label: 'Phone', Icon: Smartphone },
];

interface DeviceToggleProps {
  device: PreviewDevice;
  onChange: (device: PreviewDevice) => void;
}

/** One button for the preview's width: each click moves to the next (desktop → tablet → phone). */
export function DeviceToggle({ device, onChange }: DeviceToggleProps) {
  const index = Math.max(
    0,
    DEVICES.findIndex((entry) => entry.value === device),
  );
  const current = DEVICES[index]!;
  const next = DEVICES[(index + 1) % DEVICES.length]!;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-7"
          aria-label={`${current.label} view. Switch to ${next.label.toLowerCase()}`}
          onClick={() => onChange(next.value)}
        >
          <current.Icon
            key={current.value}
            aria-hidden
            className="animate-in duration-300 zoom-in-75 fade-in"
          />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {current.label} view · click for {next.label.toLowerCase()}
      </TooltipContent>
    </Tooltip>
  );
}
