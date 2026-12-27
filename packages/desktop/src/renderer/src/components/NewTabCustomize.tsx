import { t } from '../../../shared/i18n'
import { NTP_PARTS, togglePart, type NtpPart, type NtpPrefs } from '../lib/ntpPrefs'
import { Button, MenuTrigger, type MenuEntry } from '../ui'

const partName = (p: NtpPart): string => ({ coding: t('Coding sessions'), running: t('Running now'), library: t('Library'), servers: t('Local servers') })[p]

/** The corner button (Chrome's "Customize Chrome"): what the page shows, and the way to the app's themes. */
export function CustomizeButton({ prefs, change, onThemes }: { prefs: NtpPrefs; change(f: (p: NtpPrefs) => NtpPrefs): void; onThemes(): void }) {
  const items: MenuEntry[] = [
    ...NTP_PARTS.map((p): MenuEntry => ({ label: partName(p), checked: !prefs.off.includes(p), keepOpen: true, onSelect: () => change((x) => togglePart(x, p)) })),
    'sep', { label: t('Themes and colors'), icon: 'canvas', onSelect: onThemes },
  ]
  return <MenuTrigger label={t('Customize this page')} side="top" align="end" items={items}>{(p) => <Button {...p} variant="secondary" icon="edit" className="ntp-cust" data-testid="ntp-customize">{t('Customize')}</Button>}</MenuTrigger>
}
