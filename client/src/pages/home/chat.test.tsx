import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { ConfigContext } from '../../config-context'
import { ChatFrame } from './chat'

// What it shows then is checked by the home page's tests, which shows nothing at all until then (see home.test.tsx).
it('shows nothing until the configuration is loaded, rather than that the chat is not available', () => {
  const { container } = render(
    <ConfigContext value={{ kind: 'loading' }}>
      <ChatFrame />
    </ConfigContext>,
  )
  expect(container).toBeEmptyDOMElement()
})
