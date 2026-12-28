import { useState } from 'react'

// An address that the team member enters somewhere else, e.g. in Claude's settings, after its `label`, with « copier »,
// which copies it, and says whether it did.
export function CopyableAddress({ label, address }: { label: string; address: string }) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle')

  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(address)
      setCopy('copied')
    } catch {
      setCopy('failed')
    }
  }

  return (
    <>
      <p>
        {label}&nbsp;: <code>{address}</code>{' '}
        <button type="button" onClick={copyAddress}>
          copier
        </button>
      </p>
      {copy === 'copied' && (
        <p className="admin-notice" role="status">
          Adresse copiée.
        </p>
      )}
      {copy === 'failed' && (
        <p className="admin-error" role="alert">
          L'adresse n'a pas pu être copiée&nbsp;: sélectionnez-la pour la copier vous-même.
        </p>
      )}
    </>
  )
}
