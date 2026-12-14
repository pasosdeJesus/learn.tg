'use client'

import { useState, useCallback } from 'react'
import { logger } from '@pasosdejesus/m/debug'
import { useAuthedApi } from '@/lib/hooks/useAuthedApi'

export interface ScholarshipData {
  vaultCreated: boolean | null
  vaultBalance: number | null
  vaultBalanceSlearn: number | null
  scholarshipPerGuide: number | null
  scholarshipPerGuideSlearn: number | null
  canSubmit: boolean | null
  percentageCompleted: number | null
  completedGuides: number | null
  paidGuides: number | null
  paidGuidesUSDT: number | null
  paidGuidesSLEARN: number | null
  totalGuides: number | null
  percentagePaid: number | null
  scholarshipPaid: number | null
  scholarshipPaidSlearn: number | null
  profileScore: number | null
}

interface UseScholarshipDataProps {
  courseId?: string | number
  address?: string
}

export function useScholarshipData({ courseId, address }: UseScholarshipDataProps) {
  const { wallet, ready, authedGet } = useAuthedApi()

  const [data, setData] = useState<ScholarshipData>({
    vaultCreated: null, vaultBalance: null, vaultBalanceSlearn: null,
    scholarshipPerGuide: null, scholarshipPerGuideSlearn: null,
    canSubmit: null, percentageCompleted: null, completedGuides: null,
    paidGuides: null, paidGuidesUSDT: null, paidGuidesSLEARN: null, totalGuides: null, percentagePaid: null,
    scholarshipPaid: null, scholarshipPaidSlearn: null, profileScore: null,
  })

  const target = address || wallet

  const fetchScholarship = useCallback(async () => {
    // Wait for the identity and never query anonymously for a connected user.
    // Sin billetera también se consulta: `/api/scholarship` devuelve los datos del
    // curso y de la bóveda (fondos) sin autenticar; los campos del estudiante
    // (`profileScore`, `canSubmit`…) quedan neutros. Sirve al aviso prominente de
    // «podrás reclamar la beca» del crucigrama (R-#314).
    if (!courseId || !ready) {
      logger.info(
        `scholarship skipped: courseId=${courseId ?? 'none'} target=${target ? 'yes' : 'none'} ready=${ready}`, 'scholarship',
      )
      return
    }
    try {
      const { data: res } = await authedGet<any>(`/api/scholarship?courseId=${courseId}`)
      // Un `message` significa que la ruta no pudo calcular el avance (auth
      // transitoria o configuración). Queda en la DebugConsole para diagnosticar.
      if (res.message) logger.info('scholarship message: ' + String(res.message).trim(), 'scholarship')
      setData({
        vaultCreated: res.vaultCreated != null ? Boolean(res.vaultCreated) : null,
        vaultBalance: res.vaultBalance != null ? Number(res.vaultBalance) : null,
        vaultBalanceSlearn: res.vaultBalanceSlearn != null ? Number(res.vaultBalanceSlearn) : null,
        scholarshipPerGuide: res.amountPerGuide != null ? Number(res.amountPerGuide) : null,
        scholarshipPerGuideSlearn: res.amountPerGuideSlearn != null ? Number(res.amountPerGuideSlearn) : null,
        canSubmit: res.canSubmit != null ? res.canSubmit : null,
        percentageCompleted: res.percentageCompleted != null ? Number(res.percentageCompleted) : null,
        completedGuides: res.completedGuides != null ? Number(res.completedGuides) : null,
        paidGuides: res.paidGuides != null ? Number(res.paidGuides) : null,
        paidGuidesUSDT: res.paidGuidesUSDT != null ? Number(res.paidGuidesUSDT) : null,
        paidGuidesSLEARN: res.paidGuidesSLEARN != null ? Number(res.paidGuidesSLEARN) : null,
        totalGuides: res.totalGuides != null ? Number(res.totalGuides) : null,
        percentagePaid: res.percentagePaid != null ? Number(res.percentagePaid) : null,
        scholarshipPaid: res.amountScholarship != null ? Number(res.amountScholarship) : null,
        scholarshipPaidSlearn: res.amountScholarshipSlearn != null ? Number(res.amountScholarshipSlearn) : null,
        profileScore: res.profileScore != null ? Number(res.profileScore) : null,
      })
    } catch (e) {
      const status = (e as { response?: { status?: number } })?.response?.status
      logger.error(`scholarship failed: status=${status ?? 'none'} ${String(e)}`, 'scholarship')
      console.error('Failed to fetch scholarship data:', e)
    }
  }, [courseId, target, ready, authedGet])

  return { ...data, fetchScholarship }
}
