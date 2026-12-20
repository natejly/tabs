import { useEffect, useState } from 'react'
import { fmtDate, t } from '../../../shared/i18n'

type Info = { issuer: string; subject: string; validFrom: string; validTo: string; sha256: string }

/** The refused certificate's issuer, validity dates and SHA-256 fingerprint, shown under Advanced on the certificate warning (display only). */
export function CertDetails({ guest, url }: { guest: number | null; url: string }) {
  const [info, setInfo] = useState<Info | null>(null)
  useEffect(() => {
    let live = true
    if (guest !== null) void window.desktop.web?.certInfo(guest, url).then((i) => { if (live) setInfo(i) })
    return () => { live = false }
  }, [guest, url])
  if (!info) return null
  const day = (iso: string) => fmtDate(new Date(iso), { dateStyle: 'medium' })
  return (
    <dl className="web-cert">
      <dt>{t('Issued by')}</dt><dd>{info.issuer}</dd>
      <dt>{t('Valid from')}</dt><dd>{day(info.validFrom)}</dd>
      <dt>{t('Valid until')}</dt><dd>{day(info.validTo)}</dd>
      <dt>{t('SHA-256 fingerprint')}</dt><dd className="web-cert-fp">{info.sha256}</dd>
    </dl>
  )
}
