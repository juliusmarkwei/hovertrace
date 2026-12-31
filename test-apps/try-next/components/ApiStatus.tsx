'use client'

import { useEffect, useState } from 'react'

export function ApiStatus() {
  const [status, setStatus] = useState<string>()
  useEffect(() => {
    fetch('/api/orders')
      .then((response) => response.json() as Promise<{ status: string }>)
      .then((order) => setStatus(order.status))
  }, [])
  return <p id="status">{status ?? 'Loading…'}</p>
}
