// Página de referidos: el componente vive en el motor gdcluster; el host
// inyecta el hook de auth del core (D2, https://gitlab.com/pasosdeJesus/m/-/work_items/35).
import { ReferralsPageHost } from '@/lib/gdcluster-ui'
import { ReferralGraphLink } from '@/components/ReferralGraphLink'

export default async function ReferralsPage(props: { params: Promise<{ lang: string }> }) {
  const { lang } = await props.params
  return (
    <div>
      <div className="max-w-5xl mx-auto px-4 pt-4">
        <ReferralGraphLink lang={lang} />
      </div>
      <ReferralsPageHost params={props.params} />
    </div>
  )
}
