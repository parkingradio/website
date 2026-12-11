import { useApi } from '../../api/use-api'

// RA events from the year 2000 on, the earliest the server takes, which are every one of Parking Radio's events (see
// "Time ranges" in docs/design/server/ra-events.md).
const EVERY_RA_EVENT_FROM = '2000-01-01T00:00-05:00'

// Every one of Parking Radio's events, read from RA.
export const useEveryRaEvent = () => useApi('/api/admin/ra-events', { params: { query: { from: EVERY_RA_EVENT_FROM } } })
