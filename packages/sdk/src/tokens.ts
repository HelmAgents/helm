// Robinhood Chain (4663) tokens Helm knows to be real, with their Chainlink USD feeds (8 decimals). Every address was
// checked on the live chain on 20 December 2026 (code, symbol, decimals, feed description); contracts/script/RH.sol
// holds the same list for the registry. Compare addresses lowercased.

export interface KnownToken {
  symbol: string;
  name: string;
  token: `0x${string}`;
  decimals: number;
  kind: "quote" | "stock";
  feed: `0x${string}`;
  altFeed: `0x${string}` | null;
  /** seconds a feed answer stays usable */
  maxAge: number;
}

export const KNOWN_TOKENS: readonly KnownToken[] = [
  { symbol: "WETH", name: "Wrapped Ether", token: "0x0bd7d308f8e1639fab988df18a8011f41eacad73", decimals: 18, kind: "quote", feed: "0x78f3556b67e17df817d51ef5a990cdaf09e8d3a9", altFeed: null, maxAge: 86400 },
  { symbol: "USDG", name: "Global Dollar", token: "0x5fc5360d0400a0fd4f2af552add042d716f1d168", decimals: 6, kind: "quote", feed: "0x61b7e5650328764b076a108eff5fa7282a1b9ad2", altFeed: null, maxAge: 86400 },
  { symbol: "NVDA", name: "NVIDIA", token: "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec", decimals: 18, kind: "stock", feed: "0x379ec4f7c378f34a1b47e4f3cbebcbac3e8e9f15", altFeed: "0x321a36e441dfbada01aa6f9884f14a344e133d1f", maxAge: 345600 },
  { symbol: "SPY", name: "SPDR S&P 500 ETF", token: "0x117cc2133c37b721f49de2a7a74833232b3b4c0c", decimals: 18, kind: "stock", feed: "0x319724394d3a0e3669269846abe664cd621f9f6a", altFeed: null, maxAge: 345600 },
  { symbol: "TSLA", name: "Tesla", token: "0x322f0929c4625ed5bad873c95208d54e1c003b2d", decimals: 18, kind: "stock", feed: "0x4a1166a659a55625345e9515b32adecea5547c38", altFeed: "0x39edf5ef54150a30d2c4f1b982fbb8f93050bc37", maxAge: 345600 },
  { symbol: "COIN", name: "Coinbase", token: "0x6330d8c3178a418788df01a47479c0ce7ccf450b", decimals: 18, kind: "stock", feed: "0xa3a468a452940b7d6b69991207b508c609a98ef2", altFeed: null, maxAge: 345600 },
  { symbol: "MSTR", name: "Strategy", token: "0xec262a75e413fafd0df80480274532c79d42da09", decimals: 18, kind: "stock", feed: "0x396118bdfb181e6240e74d243f266b061c0edc3d", altFeed: null, maxAge: 345600 },
  { symbol: "CRCL", name: "Circle", token: "0xdf0992e440dd0be65bd8439b609d6d4366bf1cb5", decimals: 18, kind: "stock", feed: "0x6652edf64ba3731c4f2d3ce821a0fb1f1f6b482a", altFeed: null, maxAge: 345600 },
  { symbol: "AAPL", name: "Apple", token: "0xaf3d76f1834a1d425780943c99ea8a608f8a93f9", decimals: 18, kind: "stock", feed: "0x6b22a786baa607d76728168703a39ea9c99f2cd0", altFeed: null, maxAge: 345600 },
  { symbol: "QQQ", name: "Invesco QQQ", token: "0xd5f3879160bc7c32ebb4dc785f8a4f505888de68", decimals: 18, kind: "stock", feed: "0x80901d846d5d7b030f26b480776ee3b29374c2ae", altFeed: null, maxAge: 345600 },
  { symbol: "AMD", name: "AMD", token: "0x86923f96303d656e4aa86d9d42d1e57ad2023fdc", decimals: 18, kind: "stock", feed: "0x943a29e7ae51a4798823ca9eed2ed533b2a22c72", altFeed: null, maxAge: 345600 },
  { symbol: "AMZN", name: "Amazon", token: "0x12f190a9f9d7d37a250758b26824b97ce941bf54", decimals: 18, kind: "stock", feed: "0xd5a1508ced74c084ebf3cbe853e2c968fb2a651c", altFeed: null, maxAge: 345600 },
  { symbol: "ASML", name: "ASML", token: "0x47f93d52cbec7c6d2cfc080e154002370a60daea", decimals: 18, kind: "stock", feed: "0xb4106147e8cce40b7d46124090d373a71b70f87d", altFeed: null, maxAge: 345600 },
  { symbol: "BABA", name: "Alibaba", token: "0xad25ac6c84d497db898fa1e8387bf6af3532a1c4", decimals: 18, kind: "stock", feed: "0x62cc8f9b5f56a33c9c8a60c8b92779f523c4e984", altFeed: null, maxAge: 345600 },
  { symbol: "CLSK", name: "CleanSpark", token: "0xcbb95bbf36099d34da091dc6fa6f49efa257cee3", decimals: 18, kind: "stock", feed: "0x810c12d3a554bc47fd39597fe3b3aac4941f50ef", altFeed: null, maxAge: 345600 },
  { symbol: "CRWV", name: "CoreWeave", token: "0x5f10a1c971b69e47e059e1dc91901b59b3fb49c3", decimals: 18, kind: "stock", feed: "0xe1b3aabcafad1c94708dc1367dcff8aa4407487c", altFeed: null, maxAge: 345600 },
  { symbol: "DELL", name: "Dell", token: "0x941ae714ec6d8130c7b75d67160ca08f1e7d11dd", decimals: 18, kind: "stock", feed: "0x1c6c8cadbe02e19129c39ddb92281ce4c0bf206b", altFeed: null, maxAge: 345600 },
  { symbol: "EWY", name: "iShares MSCI South Korea ETF", token: "0x7f0abef0c07280f82c6a08ead09ded6bae2c13fc", decimals: 18, kind: "stock", feed: "0xefdf54610b62a7753ec30bdc380847c12d32e1d1", altFeed: null, maxAge: 345600 },
  { symbol: "GME", name: "GameStop", token: "0x1b0e319c6a659f002271b69db8a7df2f911c153e", decimals: 18, kind: "stock", feed: "0x27c71df6a64fb476468edf256cf72c038bab5b67", altFeed: null, maxAge: 345600 },
  { symbol: "GOOGL", name: "Alphabet", token: "0x2e0847e8910a9732eb3fb1bb4b70a580adad4fe3", decimals: 18, kind: "stock", feed: "0xf6f373a037c30f0e5010d854385ca89185ae638b", altFeed: "0x53e040d2c8c9278cbc4b702328ac652068a0e063", maxAge: 345600 },
  { symbol: "INTC", name: "Intel", token: "0xc72b96e0e48ecd4dc75e1e45396e26300bc39681", decimals: 18, kind: "stock", feed: "0x3f390c5c24628ac7c489515402235fead71d1913", altFeed: null, maxAge: 345600 },
  { symbol: "IONQ", name: "IonQ", token: "0x558378e000d634a36593e338ebacdd6207640efe", decimals: 18, kind: "stock", feed: "0x22efec4919baf55f360e0edee4abeb26de4971eb", altFeed: null, maxAge: 345600 },
  { symbol: "META", name: "Meta", token: "0xc0d6457c16cc70d6790dd43521c899c87ce02f35", decimals: 18, kind: "stock", feed: "0x7c38c00c30bee9378381e7b6135d7283356d71b1", altFeed: null, maxAge: 345600 },
  { symbol: "MSFT", name: "Microsoft", token: "0xe93237c50d904957cf27e7b1133b510c669c2e74", decimals: 18, kind: "stock", feed: "0x45c3c877c15e6ba2ebb19ea114ea508d14c1af2e", altFeed: null, maxAge: 345600 },
  { symbol: "MU", name: "Micron", token: "0xff080c8ce2e5feadaca0da81314ae59d232d4afd", decimals: 18, kind: "stock", feed: "0x425eefdcf05ed6526c3ce61af99429a228a6d596", altFeed: null, maxAge: 345600 },
  { symbol: "NBIS", name: "Nebius", token: "0x9d9c6684f596f66a64c030b93a886d51fd4d7931", decimals: 18, kind: "stock", feed: "0xe1d87b116ba0fe898998f1d140339d1fa1e09705", altFeed: null, maxAge: 345600 },
  { symbol: "ORCL", name: "Oracle", token: "0xb0992820e760d836549ba69bc7598b4af75dee03", decimals: 18, kind: "stock", feed: "0x0e6a64a2b58a6693a531e6c555f3a5d042eea844", altFeed: null, maxAge: 345600 },
  { symbol: "PLTR", name: "Palantir", token: "0x894e1ec2d74ffe5aef8dc8a9e84686accb964f2a", decimals: 18, kind: "stock", feed: "0x820abedff239034956b7a9d2f0a331f9f075eb4c", altFeed: null, maxAge: 345600 },
  { symbol: "RGTI", name: "Rigetti", token: "0x284358abc07f9359f19f4b5b4ac91901be2597ba", decimals: 18, kind: "stock", feed: "0x2a045cf1c49c61c166c036d2f06fa2d2d984f765", altFeed: null, maxAge: 345600 },
  { symbol: "RKLB", name: "Rocket Lab", token: "0x3b14c39e89d60d627b42a1a4ca45b5bb45fc12e2", decimals: 18, kind: "stock", feed: "0x045477bf65aef6f4f2386ad0164579e48381cc74", altFeed: null, maxAge: 345600 },
  { symbol: "SGOV", name: "iShares 0-3 Month Treasury Bond ETF", token: "0x92fd66527192e3e61d4ddd13322aa222de86f9b5", decimals: 18, kind: "stock", feed: "0xa0df4ee0fff975306345875e3548fcc519577a11", altFeed: null, maxAge: 345600 },
  { symbol: "SLV", name: "iShares Silver Trust", token: "0x411efb0e7f985935daec3d4c3ebaea0d0ad7d89f", decimals: 18, kind: "stock", feed: "0x209b73908e92ae021826ed79609845451ecba2ce", altFeed: null, maxAge: 345600 },
  { symbol: "SNDK", name: "Sandisk", token: "0xb90a19ff0af67f7779aff50a882a9cff42446400", decimals: 18, kind: "stock", feed: "0xfb133fa4b7b385802b693a293606682df47109a3", altFeed: "0x7fa2c251b345b8492c039a59a42b38603a05ed9b", maxAge: 345600 },
  { symbol: "SPCX", name: "SpaceX", token: "0x4a0e65a3eccec6dbe60ae065f2e7bb85fae35eea", decimals: 18, kind: "stock", feed: "0xb265810950ba6c5c0ff821c9963014a56fd8bffb", altFeed: null, maxAge: 345600 },
  { symbol: "TSM", name: "TSMC", token: "0x58ffe4a942d3885baa22d7520691f611ef09e7aa", decimals: 18, kind: "stock", feed: "0x874cf94aa8ec88fd9560094dd065f2fb3e41fc2f", altFeed: null, maxAge: 345600 },
  { symbol: "USAR", name: "USA Rare Earth", token: "0xd917b029c761d264c6a312bbbcda868658ef86a6", decimals: 18, kind: "stock", feed: "0xa994d3684e8400a6c8078226925779fdee682dd9", altFeed: null, maxAge: 345600 },
  { symbol: "USO", name: "United States Oil Fund", token: "0xa30fa36db767ad9ed3f7a60fc79526fb4d56d344", decimals: 18, kind: "stock", feed: "0x75a9c76ef439e2c7c2e5a34ab105ecfe3766431c", altFeed: null, maxAge: 345600 },
];
