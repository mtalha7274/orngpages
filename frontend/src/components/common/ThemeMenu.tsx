import { Monitor, Moon, Sun, SunMoon } from 'lucide-react';
import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { type ThemePreference, useTheme } from '@/lib/theme';
import { InlineMenuSection } from './InlineMenuSection';

const OPTIONS: { value: ThemePreference; label: string; Icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'Match my device', Icon: Monitor },
];

/** "Appearance" in an account menu: light, dark, or follow the device. `inline` opens the options under the row
 * (phones), not in a side menu. */
export function ThemeMenu({ inline = false }: { inline?: boolean }) {
  const preference = useTheme((state) => state.preference);
  const setPreference = useTheme((state) => state.setPreference);
  const options = (
    <DropdownMenuRadioGroup
      value={preference}
      onValueChange={(value) => setPreference(value as ThemePreference)}
    >
      {OPTIONS.map(({ value, label, Icon }) => (
        <DropdownMenuRadioItem key={value} value={value}>
          <Icon aria-hidden />
          {label}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
  if (inline) {
    return (
      <InlineMenuSection icon={<SunMoon aria-hidden />} label="Appearance">
        {options}
      </InlineMenuSection>
    );
  }
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <SunMoon aria-hidden />
        Appearance
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>{options}</DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
