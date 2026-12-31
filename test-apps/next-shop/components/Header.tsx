'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

const LINKS = [
  { href: '/', label: 'Orders' },
  { href: '/live', label: 'Live basket' },
  { href: '/drizzle', label: 'Drizzle' },
  { href: '/kysely', label: 'Kysely' },
  { href: '/pg', label: 'pg' },
  { href: '/mongo', label: 'Mongoose' },
  { href: '/outside', label: 'Outside APIs' },
  { href: '/limits', label: 'Harder cases' },
]

export function Header() {
  const pathname = usePathname()

  return (
    <header className="bar">
      <Link href="/" className="brand">
        Deskside
      </Link>
      <nav aria-label="Main">
        {LINKS.map(({ href, label }) => (
          <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined}>
            {label}
          </Link>
        ))}
      </nav>
    </header>
  )
}
