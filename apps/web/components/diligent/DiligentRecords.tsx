'use client'

import { useMemo } from 'react'
import { DiligentRecords as EngineRecords } from '@learn-tg/diligent/ui/diligent-records'
import { useOfflineQueue } from '@/lib/hooks/useOfflineQueue'
import { useOfflineStatus } from '@/lib/hooks/useOfflineStatus'
import { queueDiligentTransaction } from '@/lib/diligent-queue'
import * as diligentStore from '@/lib/diligent-store'

// R-#258 P6: el libro vive en el motor (`@learn-tg/diligent/ui/diligent-records`).
// Aquí sólo se le inyectan las dependencias de learn.tg: el almacén del dispositivo,
// el estado de conexión y la cola global de la app.
export function DiligentRecords({ lang = 'en', wallet }: { lang?: string; wallet: string }) {
  const { isOffline } = useOfflineStatus()
  const { flush } = useOfflineQueue()
  const deps = useMemo(
    () => ({
      store: {
        listPlans: diligentStore.listPlans,
        savePlan: diligentStore.savePlan,
        listLocalTransactions: diligentStore.listLocalTransactions,
        addLocalTransaction: diligentStore.addLocalTransaction,
        removeLocalTransaction: diligentStore.removeLocalTransaction,
        getAccounts: diligentStore.getAccounts,
        saveAccounts: diligentStore.saveAccounts,
        getBudgets: diligentStore.getBudgets,
        saveBudgets: diligentStore.saveBudgets,
        getTransactions: diligentStore.getTransactions,
        saveTransactions: diligentStore.saveTransactions,
        summarizeTransactions: diligentStore.summarizeTransactions,
        newTransactionId: diligentStore.newTransactionId,
      },
      isOffline,
      flush,
      queue: queueDiligentTransaction,
    }),
    [isOffline, flush],
  )
  return <EngineRecords lang={lang} wallet={wallet} deps={deps} />
}
