import type { AlertSettingsResponse } from '@repo/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isApiError } from '@/lib/api/errors';
import { SettingsSection } from '@/components/common/SettingsSection';
import { toast } from '@/lib/toast';
import { alertsKey, alertsQuery, updateAlerts } from './api';
import { isInstalled, isIos, promptInstall, useInstallPrompt } from './install-prompt';
import { currentPushSubscription, disablePush, enablePush, pushSupported } from './push';

/** Whether this browser already gets lead alerts as push notifications. */
function usePushOnThisDevice() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const subscription = await currentPushSubscription();
      if (alive) {
        setEnabled(Boolean(subscription) && Notification.permission === 'granted');
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  return [enabled, setEnabled] as const;
}

function useTogglePush(settings: AlertSettingsResponse | undefined) {
  const [enabled, setEnabled] = usePushOnThisDevice();
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    if (!settings?.pushPublicKey) {
      return;
    }
    setBusy(true);
    try {
      if (enabled) {
        await disablePush();
        setEnabled(false);
      } else if (await enablePush(settings.pushPublicKey)) {
        setEnabled(true);
        toast.success("You'll get new messages and orders on this device.");
      } else {
        toast.error(
          'Notifications are blocked. Allow them in your browser settings, then try again.',
        );
      }
    } catch {
      toast.error("Notifications couldn't be turned on here.");
    } finally {
      setBusy(false);
    }
  };
  return { enabled, busy, toggle };
}

/** On iPhone, notifications only work from the installed app, so the steps come first. */
function IosSteps() {
  return (
    <p className="text-xs text-muted-foreground">
      On iPhone: tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>. Open the app
      from your home screen to turn on notifications.
    </p>
  );
}

/** U5.3/U5.4/U8.4: the account's alert settings (`/account#alerts`). */
export function AlertsSection() {
  const queryClient = useQueryClient();
  const settings = useQuery(alertsQuery());
  const { enabled, busy, toggle } = useTogglePush(settings.data);
  const installEvent = useInstallPrompt((state) => state.event);
  const [phone, setPhone] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: updateAlerts,
    onSuccess: (data) => {
      queryClient.setQueryData(alertsKey, data);
      setPhone(null);
      toast.success('Saved.');
    },
    onError: (error) => {
      toast.error(isApiError(error) ? error.message : "That didn't save. Please try again.");
    },
  });

  if (!settings.data) {
    return null;
  }
  const data = settings.data;
  const phoneValue = phone ?? data.leadAlerts.phone ?? '';
  const messages = data.smsAvailable || data.whatsappAvailable;
  const saveWith = (patch: Partial<typeof data.leadAlerts>) =>
    save.mutate({
      leadAlerts: { ...data.leadAlerts, phone: phoneValue.trim() || null, ...patch },
    });

  return (
    <SettingsSection
      id="alerts"
      // Linked from emails and the Home card: the section appears after its data, so it scrolls itself.
      ref={(node) => {
        if (node && window.location.hash === '#alerts') {
          node.scrollIntoView({ block: 'start' });
        }
      }}
      title="Message and order alerts"
      description="How you hear about new messages and orders, and how your sites are doing."
    >
      {/* RE-ENGAGEMENT-PLAN RE0: reminders and the monthly report (an email's unsubscribe turns this off). */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">Reminders and monthly report</p>
          <p className="text-xs text-muted-foreground">
            A nudge when a site is ready to publish, and your visits once a month.
          </p>
        </div>
        <Button
          size="sm"
          variant={data.reminders ? 'outline' : 'default'}
          disabled={save.isPending}
          onClick={() => save.mutate({ leadAlerts: data.leadAlerts, reminders: !data.reminders })}
        >
          {data.reminders ? 'Turn off' : 'Turn on'}
        </Button>
      </div>
      {data.pushAvailable && pushSupported() && (
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">Notifications on this device</p>
            <p className="text-xs text-muted-foreground">
              New messages and orders pop up the moment they arrive.
            </p>
          </div>
          <Button
            size="sm"
            variant={enabled ? 'outline' : 'default'}
            disabled={busy || enabled === null}
            onClick={() => void toggle()}
          >
            {enabled ? 'Turn off' : 'Turn on'}
          </Button>
        </div>
      )}
      {isIos() && !isInstalled() && <IosSteps />}
      {installEvent && !isInstalled() && (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          onClick={() => void promptInstall()}
        >
          <Download aria-hidden />
          Install the app
        </Button>
      )}
      {messages && (
        <fieldset className="flex flex-col gap-2 border-t pt-3">
          <legend className="sr-only">Text messages</legend>
          <p className="text-sm font-medium">Text me new messages and orders</p>
          <Input
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="+14155550123"
            aria-label="Mobile number, international format"
            value={phoneValue}
            onChange={(event) => setPhone(event.target.value)}
          />
          <div className="flex flex-wrap gap-4 text-sm">
            {data.smsAvailable && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={data.leadAlerts.sms}
                  disabled={!phoneValue.trim()}
                  onChange={(event) => saveWith({ sms: event.target.checked })}
                />
                SMS
              </label>
            )}
            {data.whatsappAvailable && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={data.leadAlerts.whatsapp}
                  disabled={!phoneValue.trim()}
                  onChange={(event) => saveWith({ whatsapp: event.target.checked })}
                />
                WhatsApp
              </label>
            )}
          </div>
          {phone !== null && (
            <Button
              size="sm"
              className="self-start"
              disabled={save.isPending}
              onClick={() => saveWith({})}
            >
              Save number
            </Button>
          )}
        </fieldset>
      )}
    </SettingsSection>
  );
}
