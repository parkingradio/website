// What RA's GraphQL endpoint answers, for the tests that stub it rather than ask RA.

// One of Parking Radio's events on RA, as RA gives it.
export const graphqlEvent = {
  id: '2512073',
  title: 'PLEINE LUNE TAKEOVER',
  startTime: '2026-09-25T18:00:00.000',
  endTime: '2026-09-25T22:00:00.000',
  contentUrl: '/events/2512073',
  venue: { name: 'Parking.Radio', area: { name: 'Quebec City', ianaTimeZone: 'America/Toronto' } },
  lineup: '<artist id="100001">Nadia Quartz</artist>\u00a0\nDJ ORPHEA\n\nILAN &amp; PAPA V \n',
  artists: [{ name: 'Nadia Quartz' }],
  images: [
    { filename: 'https://images.ra.co/back.jpg', type: 'FLYERBACK' },
    { filename: 'https://images.ra.co/front.png', type: 'FLYERFRONT' },
  ],
}

// RA's answer for Parking Radio's events: that event, upcoming, and a past one with what RA can leave out.
export const raResponse = {
  data: {
    promoter: {
      contentUrl: '/promoters/183980',
      upcoming: [graphqlEvent],
      past: [{ ...graphqlEvent, id: '1', contentUrl: '/events/1', venue: null, lineup: null, artists: [{ name: 'Tagged Only' }], images: [], endTime: null }],
    },
  },
}
