// Página de referidos: el componente vive en el motor gdcluster; el host
// inyecta el hook de auth del core (D2, https://gitlab.com/pasosdeJesus/m/-/work_items/35).
import Link from 'next/link'
import { ReferralsPageHost } from '@/lib/gdcluster-ui'

export default async function ReferralsPage(props: { params: Promise<{ lang: string }> }) {
  const { lang } = await props.params
  return (
    <div>
      <div className="max-w-5xl mx-auto px-4 pt-4">
        <Link
          href={`/${lang}/referrals/graph`}
          className="inline-block text-sm text-blue-600 hover:underline"
        >
          {lang === 'es' ? 'Ver mi grafo de referidos →' : 'View my referral graph →'}
        </Link>
      </div>
      <ReferralsPageHost params={props.params} />
    </div>
  )
}
