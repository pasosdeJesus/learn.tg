import 'next-auth'
import 'next-auth/jwt'

declare module 'next-auth' {
  interface Session {
    address?: string
    walletScheme?: 'eoa' | 'pq'
    user?: {
      name?: string
      email?: string
      image?: string
    }
  }

  interface User {
    address?: string
    walletScheme?: 'eoa' | 'pq'
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    address?: string
    walletScheme?: 'eoa' | 'pq'
  }
}
