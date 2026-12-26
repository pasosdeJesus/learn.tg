'use client'

import { createComponentT } from '@/lib/hooks/useTranslation'
import { useState, useMemo } from 'react'
import Link from 'next/link'
import { WalletPanel } from '@/components/WalletPanel'
import { useAuthAddress } from '@/lib/hooks/useAuthAddress'
import { openInAppWalletDialog } from '@/lib/in-app-wallet-dialog'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@pasosdejesus/m/shadcn-components/ui/table'
import { Button } from '@pasosdejesus/m/shadcn-components/ui/button'
import { CountryFlag } from '@learn-tg/gdcluster/components/CountryFlag'
import { formatUSDT, formatCELO } from '@/lib/format'
import { ChevronUp, ChevronDown } from 'lucide-react'
import type { LeaderboardRow } from '@/types/leaderboard'

export type SortField = 'slearn_balance' | 'scholarship_usdt' | 'ubi_celo' | 'donations_usdt' | 'sbt_count' | 'guide_approved' | 'guide_usdt' | 'guide_slearn' | 'guide_score' | 'platform_score' | 'profilescore' | 'referral_count'
export type SortOrder = 'asc' | 'desc'

interface LeaderboardTableProps {
  data: LeaderboardRow[]
  pagination?: {
    page: number
    limit: number
    total: number
    totalPages: number
  }
  sortBy: SortField
  sortOrder: SortOrder
  onSortChange: (sortBy: SortField, sortOrder: SortOrder) => void
  onPageChange?: (page: number) => void
  isLoading?: boolean
  lang?: string
  totals?: {
    totalUsers: number
    totalUsersWithSLEARN: number
    totalSLEARNBalance: number
    totalScholarshipUSDT: number
    totalUBICELO: number
    totalDonationsUSDT: number
    // Referidos (R-#163): el total de la plataforma (la columna por fila va en cada fila).
    totalReferrals?: number
  }
}

export function LeaderboardTable({
  data,
  pagination,
  sortBy,
  sortOrder,
  onSortChange,
  onPageChange,
  isLoading = false,
  lang = 'en',
  totals,
}: LeaderboardTableProps) {
  const { address } = useAuthAddress()
  const [donateTarget, setDonateTarget] = useState<{ address: string; label: string } | null>(null)
  const [donateError, setDonateError] = useState('')
  const [donateLoading, setDonateLoading] = useState<number | null>(null)

  // Translation helper
  const t = useMemo(() => createComponentT(lang, {
    en: { rank: 'Rank', user: 'User', ctry: 'Ctry', country: 'Country', profileScore: 'Profile Score', platformScore: 'Platform Score', slearn: 'SLEARN', scholarship: 'Scholarship (USDT)', ubi: 'UBI (CELO)', donations: 'Donations (USDT)', sbt: 'SBTs', guideScore: 'Guide Score', guidesApproved: 'Approved', guidesUsdt: 'Paid USDT', guidesSlearn: 'Paid SLEARN', referrals: 'Referrals', donate: 'Donate', connectToDonate: 'Connect your wallet to donate.', noWalletToDonate: 'This user has no public wallet to receive a donation.', cannotDonateSelf: 'This is your own wallet.', donateLoadError: 'Could not load the user wallet.', noData: 'No data available', unknown: 'Unknown', totalUsers: 'Total Users', usersWithSLEARN: 'Users with SLEARN', totalSLEARN: 'Total SLEARN', scholarships: 'Scholarships', donationsLabel: 'Donations', showing: 'Showing {{0}} of {{1}} users', previous: 'Previous', pageOf: 'Page {{0}} of {{1}}', next: 'Next' },
    es: { rank: 'Posición', user: 'Usuario', ctry: 'País', country: 'País', profileScore: 'Puntaje de Perfil', platformScore: 'Puntaje de Plataforma', slearn: 'SLEARN', scholarship: 'Beca (USDT)', ubi: 'UBI (CELO)', donations: 'Donaciones (USDT)', sbt: 'SBTs', guideScore: 'Puntaje en Guías', guidesApproved: 'Aprobadas', guidesUsdt: 'Pagadas USDT', guidesSlearn: 'Pagadas SLEARN', referrals: 'Referidos', donate: 'Donar', connectToDonate: 'Conecta tu billetera para donar.', noWalletToDonate: 'Este usuario no tiene una billetera pública para recibir la donación.', cannotDonateSelf: 'Esa es tu propia billetera.', donateLoadError: 'No se pudo cargar la billetera del usuario.', noData: 'No hay datos disponibles', unknown: 'Desconocido', totalUsers: 'Total Usuarios', usersWithSLEARN: 'Usuarios con SLEARN', totalSLEARN: 'Total SLEARN', scholarships: 'Becas', donationsLabel: 'Donaciones', showing: 'Mostrando {{0}} de {{1}} usuarios', previous: 'Anterior', pageOf: 'Página {{0}} de {{1}}', next: 'Siguiente' },
  }), [lang])

  const openDonate = async (row: LeaderboardRow) => {
    setDonateError('')
    if (!address) {
      setDonateError(t('connectToDonate'))
      return
    }
    setDonateLoading(row.usuario_id)
    try {
      const res = await fetch(`/api/user/${row.usuario_id}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const profile = await res.json().catch(() => ({}))
      const wallets: unknown = profile?.wallets
      const wallet = Array.isArray(wallets)
        ? wallets
            .map((w: any) => (typeof w === 'string' ? w : w?.address))
            .find((value: unknown): value is string =>
              typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value))
        : null
      if (!wallet) {
        setDonateError(t('noWalletToDonate'))
        return
      }
      if (wallet.toLowerCase() === address.toLowerCase()) {
        setDonateError(t('cannotDonateSelf'))
        return
      }
      setDonateTarget({ address: wallet, label: row.username })
    } catch {
      setDonateError(t('donateLoadError'))
    } finally {
      setDonateLoading(null)
    }
  }

  const handleSort = (field: SortField) => {
    if (sortBy === field) {
      // Toggle order if same field
      onSortChange(field, sortOrder === 'asc' ? 'desc' : 'asc')
    } else {
      // New field, default to descending (higher values first)
      onSortChange(field, 'desc')
    }
  }

  const SortableHeader = ({ field, children }: { field: SortField; children: React.ReactNode }) => {
    const isActive = sortBy === field
    return (
      <Button
        variant="ghost"
        onClick={() => handleSort(field)}
        className="h-auto p-0 font-medium hover:bg-transparent"
      >
        {children}
        {isActive && (
          <span className="ml-1">
            {sortOrder === 'asc' ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </span>
        )}
      </Button>
    )
  }

  // Calculate rank based on position in data (considering pagination)
  const startRank = pagination ? (pagination.page - 1) * pagination.limit + 1 : 1

  return (
    <div className="space-y-4">
      {donateError && (
        <p className="text-sm text-red-600" role="alert" data-testid="leaderboard-donate-error">{donateError}</p>
      )}
      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[60px] md:w-[80px]">
                <span className="md:hidden">#</span>
                <span className="hidden md:inline">{t('rank')}</span>
              </TableHead>
              <TableHead className="min-w-[120px] md:min-w-[150px]">{t('user')}</TableHead>
              <TableHead className="min-w-[70px] md:min-w-[120px]">
                <span className="md:hidden">{t('ctry')}</span>
                <span className="hidden md:inline">{t('country')}</span>
              </TableHead>
              <TableHead className="text-right">
                <SortableHeader field="platform_score">{t('platformScore')}</SortableHeader>
              </TableHead>
              <TableHead className="text-right">
                <SortableHeader field="guide_score">{t('guideScore')}</SortableHeader>
              </TableHead>
              <TableHead className="text-right">
                <SortableHeader field="guide_approved">{t('guidesApproved')}</SortableHeader>
              </TableHead>
              <TableHead className="text-right">
                <SortableHeader field="guide_usdt">{t('guidesUsdt')}</SortableHeader>
              </TableHead>
              <TableHead className="text-right">
                <SortableHeader field="guide_slearn">{t('guidesSlearn')}</SortableHeader>
              </TableHead>
              <TableHead className="text-right">
                <SortableHeader field="profilescore">{t('profileScore')}</SortableHeader>
              </TableHead>
              <TableHead className="text-right">
                <SortableHeader field="slearn_balance">
                  <span className="md:hidden">{t('slearn')}</span>
                  <span className="hidden md:inline">{t('slearn')}</span>
                </SortableHeader>
              </TableHead>
              <TableHead className="text-right">
                <SortableHeader field="scholarship_usdt">
                  {t('scholarship')}
                </SortableHeader>
              </TableHead>
              <TableHead className="text-right">
                <SortableHeader field="ubi_celo">
                  {t('ubi')}
                </SortableHeader>
              </TableHead>
              <TableHead className="text-right">
                <SortableHeader field="donations_usdt">
                  {t('donations')}
                </SortableHeader>
              </TableHead>
              <TableHead className="text-right">
                <SortableHeader field="sbt_count">
                  {t('sbt')}
                </SortableHeader>
              </TableHead>
              <TableHead className="text-right">
                <SortableHeader field="referral_count">{t('referrals')}</SortableHeader>
              </TableHead>
              <TableHead className="text-right">{t('donate')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              // Loading skeleton
              Array.from({ length: pagination?.limit || 10 }).map((_, index) => (
                <TableRow key={`skeleton-${index}`}>
                  <TableCell><div className="h-4 bg-muted rounded w-8"></div></TableCell>
                  <TableCell><div className="h-4 bg-muted rounded w-24"></div></TableCell>
                  <TableCell><div className="h-4 bg-muted rounded w-16"></div></TableCell>
                  <TableCell className="text-right"><div className="h-4 bg-muted rounded w-12 ml-auto"></div></TableCell>
                  <TableCell className="text-right"><div className="h-4 bg-muted rounded w-12 ml-auto"></div></TableCell>
                  <TableCell className="text-right"><div className="h-4 bg-muted rounded w-12 ml-auto"></div></TableCell>
                  <TableCell className="text-right"><div className="h-4 bg-muted rounded w-20 ml-auto"></div></TableCell>
                  <TableCell className="text-right"><div className="h-4 bg-muted rounded w-20 ml-auto"></div></TableCell>
                  <TableCell className="text-right"><div className="h-4 bg-muted rounded w-20 ml-auto"></div></TableCell>
                  <TableCell className="text-right"><div className="h-4 bg-muted rounded w-20 ml-auto"></div></TableCell>
                  <TableCell className="text-right"><div className="h-4 bg-muted rounded w-12 ml-auto"></div></TableCell>
                  <TableCell className="text-right"><div className="h-4 bg-muted rounded w-12 ml-auto"></div></TableCell>
                  <TableCell className="text-right"><div className="h-4 bg-muted rounded w-12 ml-auto"></div></TableCell>
                  <TableCell className="text-right"><div className="h-4 bg-muted rounded w-12 ml-auto"></div></TableCell>
                  <TableCell className="text-right"><div className="h-4 bg-muted rounded w-12 ml-auto"></div></TableCell>
                  <TableCell className="text-right"><div className="h-4 bg-muted rounded w-16 ml-auto"></div></TableCell>
                </TableRow>
              ))
            ) : data.length === 0 ? (
              <TableRow>
                <TableCell colSpan={16} className="text-center py-8 text-muted-foreground">
                  {t('noData')}
                </TableCell>
              </TableRow>
            ) : (
              data.map((row, index) => (
                <TableRow key={row.usuario_id}>
                  <TableCell className="font-medium">{row.canonical_rank ?? startRank + index}</TableCell>
                  <TableCell className="font-medium">
                    <Link 
                      href={`/${lang}/user/${row.usuario_id}`}
                      className="text-primary hover:underline"
                    >
                      {row.username}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <CountryFlag alfa2={row.pais_alfa2} />
                      <span className="text-sm text-muted-foreground hidden md:inline">
                        {row.pais_nombre || row.pais_alfa2 || t('unknown')}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-mono font-bold text-amber-700">
                    {row.platform_score ?? '-'}
                  </TableCell>
                  <TableCell className="text-right font-mono font-bold text-emerald-700">
                    {row.guide_score ?? 0}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {row.guide_approved ?? 0}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {row.guide_usdt ?? 0}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {row.guide_slearn ?? 0}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {row.profilescore ?? '-'}
                  </TableCell>
                  <TableCell className="text-right font-mono text-emerald-600">
                    {row.slearn_balance?.toFixed(2) ?? '0.00'}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {formatUSDT(row.scholarship_usdt)}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {formatCELO(row.ubi_celo)}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {formatUSDT(row.donations_usdt)}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {row.sbt_count ?? 0}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {row.referral_count ?? '-'}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      data-testid={`leaderboard-donate-${row.usuario_id}`}
                      disabled={donateLoading === row.usuario_id}
                      onClick={() => { void openDonate(row) }}
                      className="h-7 px-2 text-xs"
                    >
                      {donateLoading === row.usuario_id ? '…' : t('donate')}
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {!isLoading && totals && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mt-6">
          <div className="p-3 rounded-md border bg-muted/30">
            <div className="text-xs text-muted-foreground uppercase tracking-wider font-semibold">{t('totalUsers')}</div>
            <div className="text-lg font-bold">{totals.totalUsers}</div>
          </div>
          <div className="p-3 rounded-md border bg-muted/30">
            <div className="text-xs text-muted-foreground uppercase tracking-wider font-semibold">{t('usersWithSLEARN')}</div>
            <div className="text-lg font-bold">{totals.totalUsersWithSLEARN}</div>
          </div>
          <div className="p-3 rounded-md border bg-muted/30">
            <div className="text-xs text-muted-foreground uppercase tracking-wider font-semibold">{t('totalSLEARN')}</div>
            <div className="text-lg font-bold text-emerald-600">{(totals.totalSLEARNBalance ?? 0).toFixed(2)}</div>
          </div>
          <div className="p-3 rounded-md border bg-muted/30">
            <div className="text-xs text-muted-foreground uppercase tracking-wider font-semibold">{t('scholarships')}</div>
            <div className="text-lg font-bold">{formatUSDT(totals.totalScholarshipUSDT)}</div>
          </div>
          <div className="p-3 rounded-md border bg-muted/30">
            <div className="text-xs text-muted-foreground uppercase tracking-wider font-semibold">{t('ubi')}</div>
            <div className="text-lg font-bold">{formatCELO(totals.totalUBICELO)}</div>
          </div>
          <div className="p-3 rounded-md border bg-muted/30">
            <div className="text-xs text-muted-foreground uppercase tracking-wider font-semibold">{t('donationsLabel')}</div>
            <div className="text-lg font-bold">{formatUSDT(totals.totalDonationsUSDT)}</div>
          </div>
          {/* R-#163: el total de referidos de la plataforma (la columna por fila va en la tabla) */}
          <div className="p-3 rounded-md border bg-muted/30">
            <div className="text-xs text-muted-foreground uppercase tracking-wider font-semibold">{t('referrals')}</div>
            <div className="text-lg font-bold">{totals.totalReferrals ?? 0}</div>
          </div>
        </div>
      )}

      {pagination && onPageChange && (
        <div className="flex items-center justify-between">
          <div className="text-sm text-muted-foreground">
            {t('showing', String(data.length), String(pagination.total))}
          </div>
          <div className="flex items-center space-x-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => onPageChange(pagination.page - 1)}
              disabled={pagination.page <= 1 || isLoading}
            >
              {t('previous')}
            </Button>
            <span className="text-sm">
              {t(`Page ${pagination.page} of ${pagination.totalPages}`, `Página ${pagination.page} de ${pagination.totalPages}`)}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => onPageChange(pagination.page + 1)}
              disabled={pagination.page >= pagination.totalPages || isLoading}
            >
              {t('next')}
            </Button>
          </div>
        </div>
      )}
      {donateTarget && (
        <WalletPanel
          key={donateTarget.address}
          lang={lang}
          open
          onOpenChange={(open) => { if (!open) setDonateTarget(null) }}
          address={address || ''}
          initialTab="send"
          initialSend={{ token: 'USDT', to: donateTarget.address, amount: '' }}
          onRequestUnlock={openInAppWalletDialog}
        />
      )}
    </div>
  )
}

export default LeaderboardTable