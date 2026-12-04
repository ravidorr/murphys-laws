// The IndexNow key (https://www.indexnow.org/documentation). It is public by design, not a secret: the protocol proves
// ownership of the site by asking the search engine to fetch `https://murphys-laws.com/<key>.txt`, whose whole content is
// the key. This constant is the one place the key is written down; the key file is `web/public/<key>.txt`, and
// web/tests/indexnow.test.ts fails when the two disagree. Rotating the key means changing this line and renaming that file.
export const INDEXNOW_KEY = 'f9721042433db1168d65da4bf1693d92';
