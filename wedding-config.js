// All wedding prices and terms live here. Change a number and the page updates; no other edit needed.
window.KIM_WEDDING = {
  // Show the Twogether in Texas line on Covenant Foundations only after Apostle Joshua is a registered provider.
  twogetherProvider: false,
  phone: "469-464-8293",
  email: "jporo@kim.church",
  packages: [
    {
      id: "simple", name: "Simple Covenant", price: 300, popular: false,
      includes: [
        "Short, meaningful ceremony (15 to 20 minutes)",
        "One planning call",
        "Signing and filing your marriage license"
      ],
      note: "Ideal for courthouse-style, backyard or elopement weddings."
    },
    {
      id: "full", name: "Full Ceremony", price: 550, popular: true,
      includes: [
        "Custom ceremony written around your story",
        "Two planning meetings",
        "Rehearsal attendance",
        "Help writing your vows",
        "Signing and filing your marriage license"
      ]
    },
    {
      id: "foundations", name: "Covenant Foundations", price: 850, popular: false,
      includes: [
        "Everything in Full Ceremony",
        "4 biblical premarital counseling sessions"
      ],
      twogether: "Twogether in Texas certificate: save $60 on your marriage license and skip the 72-hour waiting period."
    }
  ],
  addons: [
    { id: "rehearsal", name: "Rehearsal for the Simple Covenant package", price: 100 },
    { id: "unity", name: "Unity ceremony (sand, candle or communion)", price: 50 },
    { id: "bilingual", name: "Bilingual or cultural ceremony elements", price: 75 },
    { id: "renewal", name: "Vow renewal", price: 300 },
    { id: "travel", name: "Travel beyond 25 miles from Bedford", price: 1, unit: "per mile, round trip" }
  ],
  terms: {
    depositPercent: 50,
    balanceDueWeeks: 2,
    discountDays: "Friday and Sunday",
    discountAmount: 50
  },
  areas: ["Bedford", "Grapevine", "Southlake", "Colleyville", "Hurst", "Euless"]
};
