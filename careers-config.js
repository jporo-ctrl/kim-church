// careers-config.js: everything about the volunteer roles lives here (pages and the API both read it).
// To change a role, its qualifications, or the wording on the forms, edit this one file.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KIM_CAREERS = factory();
})(typeof self !== "undefined" ? self : this, function () {
  return {
    version: "2026-12-v1",
    // SermonCraft Pro accounts that own the KIM Church team. The first one that belongs to a church named like KIM is used.
    scpOwnerEmails: ["joshuaporo@gmail.com", "jporo@kim.church"],
    scpAppUrl: "https://app.sermoncraftpro.com",
    passMark: 0.8,

    // The statement of faith people must affirm (copied from kim.church). Set ready to false to close applications.
    faith: {
      ready: true,
      title: "Statement of Faith",
      items: [
        { title: "God", refs: "Genesis 1:1, John 1:1-14", text: "We believe in one God, eternally existing in three persons: Father, Son, and Holy Spirit \u2014 Creator of all things and source of all life." },
        { title: "Jesus Christ", refs: "John 14:6, 1 Corinthians 15:3-4", text: "Jesus Christ is the Son of God, fully God and fully man. He lived sinlessly, died for our sins, and rose on the third day, providing salvation for all who believe." },
        { title: "Holy Spirit", refs: "Acts 1:8, John 14:26", text: "The Holy Spirit empowers believers for Godly living, equips them with spiritual gifts, and guides them in their walk with Christ." },
        { title: "The Bible", refs: "2 Timothy 3:16-17", text: "The Bible is the inspired, inerrant Word of God \u2014 authoritative in all matters of faith and practice." },
        { title: "Salvation", refs: "Ephesians 2:8-9", text: "Salvation is by grace through faith in Jesus Christ alone \u2014 a free gift, not based on works, but on God's love and mercy." },
        { title: "Eternal Life", refs: "John 3:16, Revelation 20:15", text: "We believe in eternal life with God for all who trust in Jesus Christ, and in the reality of eternal separation from God for those who reject Him." },
      ],
    },

    tithe: {
      verse: "Bring ye all the tithes into the storehouse, that there may be meat in mine house, and prove me now herewith, saith the LORD of hosts, if I will not open you the windows of heaven, and pour you out a blessing, that there shall not be room enough to receive it.",
      ref: "Malachi 3:10",
      label: "I understand that tithing, giving the first tenth of my income through my local church, is a biblical command, and I commit to tithe.",
    },

    background: {
      label: "I have read the disclosure above, and I authorize KIM Church (Kingdom Insights Ministries) and its screening company to obtain a background check about me.",
      paragraphs: [
        "KIM Church (Kingdom Insights Ministries) requires a background check for every volunteer, and anyone who serves children must also complete Child Safety Training.",
        "I understand that KIM Church may obtain a consumer report and a criminal history report about me through a screening company. These reports may include criminal records, sex offender registry status, identity verification and other public records. I authorize KIM Church and its screening company to obtain these reports before I serve and while I continue to serve.",
        "I understand that I will enter my Social Security number and date of birth directly on the screening company's own secure website, and that KIM Church does not ask for or collect them on this website. The screening company will also give me its own disclosure and authorization form to complete.",
      ],
    },

    volunteerNotice: "Every role on this page is a volunteer role today. As KIM Church (Kingdom Insights Ministries) becomes established, we expect some of these roles to become paid positions. That is our hope, not a promise or a job offer, and serving as a volunteer does not guarantee a paid position.",

    common: [
      "Is 18 years of age or older.",
      "Is a born again believer who affirms KIM Church's Statement of Faith, including that Jesus Christ is Lord.",
      "Commits to tithe as a biblical command.",
      "Attends KIM Church in person every Sunday (required) and is committed to its vision.",
      "Agrees to a background check and provides two references.",
      "Serves with a humble, teachable, team spirit and keeps people's confidences.",
    ],

    teams: ["Pastoral and Administration", "Worship, Sound and Media", "Children's Ministry", "Welcome and Hospitality", "Creative and Communications", "More Ways to Serve"],

    roles: [
      {
        id: "associate-pastor", team: "Pastoral and Administration", title: "Associate Pastor",
        summary: "Helps shepherd the congregation alongside the lead pastor through prayer, teaching, visitation and pastoral care.",
        qualifications: [
          "A mature believer with a proven record of faithful service in a local church.",
          "Ministry training, ordination, Bible school or equivalent ministry experience.",
          "Able to teach or preach the Word of God clearly, and to counsel and pray with people.",
          "A pastor or ministry leader who can recommend you as a reference.",
          "Walks in integrity at home, at work and online, and submits to the leadership of the church.",
        ],
        time: "Sundays, plus about 5 hours a week during the week.",
      },
      {
        id: "outreach-pastor", team: "Pastoral and Administration", title: "Outreach Pastor",
        summary: "Leads KIM Church's outreach in Bedford and the Hurst, Euless and Bedford area, helping us reach, invite and welcome new people.",
        qualifications: [
          "A mature believer with a heart for evangelism and a proven record of faithful service in a local church.",
          "Experience leading or taking part in outreach, such as street evangelism, community events, invitation campaigns or guest follow-up.",
          "Able to share the gospel clearly and respectfully, and to train, organize and encourage volunteers.",
          "Follows up with new contacts and guests with care and keeps simple, accurate records.",
          "Ministry training, ordination or ministry experience, with a pastor or ministry leader who can recommend you as a reference.",
          "Walks in integrity at home, at work and online, and submits to the leadership of the church.",
        ],
        time: "Sundays, plus about 5 hours a week for outreach events and follow-up.",
      },
      {
        id: "church-admin", team: "Pastoral and Administration", title: "Church Administrator",
        summary: "Keeps the ministry organized: records, schedules, communication, volunteer coordination and follow-up with visitors.",
        qualifications: [
          "Strong organization, follow-through and written communication skills.",
          "Comfortable with email, calendars, spreadsheets and learning new software, including volunteer management tools.",
          "Able to handle private information with complete confidentiality.",
          "Dependable and responsive, and able to meet deadlines without being reminded.",
        ],
        time: "About 5 hours a week, mostly flexible.",
      },
      {
        id: "worship-leader", team: "Worship, Sound and Media", title: "Worship Leader",
        summary: "Leads the congregation into the presence of God each Sunday and leads the worship team.",
        qualifications: [
          "A lifestyle of worship, prayer and personal devotion.",
          "A strong, in-tune voice and the ability to lead a congregation in song with confidence.",
          "Experience leading worship in a church or ministry setting.",
          "Able to choose songs that are Scripture-based and to lead a band and singers in rehearsal.",
          "Humble, teachable and able to work under pastoral direction.",
        ],
        sample: true,
        time: "Sunday mornings, plus one rehearsal a week.",
      },
      {
        id: "pianist", team: "Worship, Sound and Media", title: "Pianist or Keyboardist",
        summary: "Supports the worship leader and the team with skilled keys for every Sunday service.",
        qualifications: [
          "Proficient on piano or keyboard, playing from chord charts, lead sheets or by ear.",
          "Able to follow a worship leader, change keys and flow with the Spirit.",
          "Dependable for Sunday mornings and weekly rehearsal.",
        ],
        sample: true,
        time: "Sunday mornings, plus one rehearsal a week.",
      },
      {
        id: "guitarist", team: "Worship, Sound and Media", title: "Guitarist",
        summary: "Plays acoustic or electric guitar on the worship team.",
        qualifications: [
          "Skilled on acoustic or electric guitar, playing from chord charts or by ear.",
          "Plays with good timing and tone, and knows when to play and when to leave space.",
          "Dependable for Sunday mornings and weekly rehearsal.",
        ],
        sample: true,
        time: "Sunday mornings, plus one rehearsal a week.",
      },
      {
        id: "drummer", team: "Worship, Sound and Media", title: "Drummer",
        summary: "Keeps the rhythm and builds the dynamics of worship.",
        qualifications: [
          "Solid time and feel, with control over volume for a shared meeting space.",
          "Able to follow the worship leader and play with dynamics from soft to strong.",
          "Dependable for Sunday mornings and weekly rehearsal.",
        ],
        sample: true,
        time: "Sunday mornings, plus one rehearsal a week.",
      },
      {
        id: "sound-engineer", team: "Worship, Sound and Media", title: "Sound Engineer",
        summary: "Runs the sound system so the worship, the message and every voice are clear and balanced each Sunday.",
        qualifications: [
          "Hands-on experience running a mixing console, microphones, monitors and a PA system, in a church or live-event setting.",
          "Able to set up and pack down equipment, run a sound check, and fix common problems such as feedback and dropouts quickly and calmly.",
          "A good ear for a clean, balanced mix, with control over volume for a shared meeting space.",
          "Works well with the worship leader and the pastor, and follows cues during the service.",
          "Dependable for Sunday mornings, from setup to the end of the service, and for one rehearsal a week.",
        ],
        sample: true,
        time: "Sunday mornings, from setup to the end of the service, plus one rehearsal a week.",
      },
      {
        id: "childrens-teacher", team: "Children's Ministry", title: "Children's Teacher",
        summary: "Teaches the Bible to children in a safe, joyful classroom and helps every child feel loved and known.",
        qualifications: [
          "A genuine love for children, with patience, warmth and a gentle, steady spirit.",
          "Completes KIM Church's Child Safety Training before serving. It covers child sexual abuse awareness, how to protect children, how to spot warning signs and how to report.",
          "Passes a background check, with no exceptions for anyone serving children.",
          "Two references, including one from a church or ministry leader.",
          "Agrees to follow KIM Church's child safety rules, including never being alone with a child out of sight of others.",
        ],
        requiresTraining: true,
        time: "Sunday mornings.",
      },
      {
        id: "hospitality-director", team: "Welcome and Hospitality", title: "Hospitality and Serve Director",
        summary: "Leads the people who welcome, usher and serve, so every guest feels at home from the parking lot to the closing prayer.",
        qualifications: [
          "A warm, welcoming personality and a servant's heart.",
          "Experience leading or coordinating volunteers or a team.",
          "Organized, able to build schedules and to train and encourage greeters and ushers.",
          "Able to handle guest questions and concerns calmly and kindly.",
        ],
        time: "Sunday mornings, plus about 2 hours a week of planning.",
      },
      {
        id: "social-creative", team: "Creative and Communications", title: "Social Media and Creative Arts",
        summary: "Tells the story of the church through photos, video, graphics and posts, and helps invite the community.",
        qualifications: [
          "Experience creating content such as photos, short videos, graphics or writing.",
          "Familiar with Facebook, Instagram, TikTok and YouTube, and with simple editing tools.",
          "Able to post consistently each week and to keep a message clear and true to the ministry.",
          "A portfolio or sample of your work to share with your application.",
        ],
        sample: true,
        time: "About 4 hours a week, mostly flexible.",
      },
      {
        id: "other", team: "More Ways to Serve", title: "Other Ways to Serve",
        summary: "Ushers, intercessors, small group leaders and many more. If you feel called to serve in a way not listed here, tell us.",
        qualifications: [
          "Tell us in your application where you feel called to serve and what you bring.",
          "Every volunteer meets the requirements listed under Every volunteer.",
        ],
        time: "To be discussed.",
      },
    ],

    // Child Safety Training questions. The correct answers stay on the server (api/careers.js reads this file too).
    training: [
      { q: "Who most often sexually abuses children?", options: ["Strangers who do not know the child", "Someone the child already knows and trusts", "Only people with a criminal record", "Only people from outside the church"], answer: 1, why: "Most children who are harmed are harmed by someone they know and trust. That is why our safeguards apply to everyone, including volunteers and leaders." },
      { q: "What does KIM Church's two-adult rule require?", options: ["One well-trusted adult may be alone with a child", "At least two trained, unrelated adults are present with children at all times, and no adult is alone with a child out of sight", "Parents must stay in every classroom", "Teachers may take a child to another room if the child asks"], answer: 1, why: "Two trained, unrelated adults and open sight lines protect children and protect volunteers from false accusations." },
      { q: "What is grooming?", options: ["A single sudden act", "A gradual process of building trust, giving special attention or gifts, testing boundaries and creating secrecy so that abuse becomes possible", "A normal way of disciplining a child", "Something that only happens online"], answer: 1, why: "Grooming is slow and looks kind. Watching for patterns of behavior matters more than looking for one single act." },
      { q: "A child begins to tell you something worrying and says, \"Promise you won't tell anyone.\" What do you do?", options: ["Promise to keep it a secret so the child keeps talking", "Stay calm, listen, thank the child for telling you, and do not promise secrecy. Say you will get help to keep them safe", "Tell the child they must be mistaken", "Wait a few weeks to see if it happens again"], answer: 1, why: "Never promise secrecy. You cannot keep a promise that a child's safety depends on you breaking." },
      { q: "Should you question the child in detail to find out exactly what happened?", options: ["Yes, ask for every detail right away", "No. Listen, do not interrogate, write down the child's own words afterward, and report. Trained investigators do the interviewing", "Yes, but only if the parents are not around", "Yes, so you can decide whether it is serious"], answer: 1, why: "Leading questions can harm an investigation and upset the child. Your job is to listen, comfort and report." },
      { q: "In Texas, who must report when they have reasonable cause to believe a child has been abused or neglected?", options: ["Only police officers", "Only pastors and teachers", "Any person, and the report must be made immediately", "Only the child's parents"], answer: 2, why: "Texas law (Family Code 261.101) says any person with reasonable cause to believe a child has been harmed must report immediately. Failing to report can be a crime (Family Code 261.109)." },
      { q: "You tell your pastor about a concern. Is that enough?", options: ["Yes, telling the pastor ends your responsibility", "No. Tell church leadership so they can respond, and also make the report yourself. Do not assume someone else already did", "Yes, as long as you tell the pastor in writing", "No, you should discuss it with other volunteers first"], answer: 1, why: "Tell leadership, but make the report yourself to the Texas Abuse Hotline or law enforcement. Do not rely on anyone else to do it." },
      { q: "Where do you report suspected child abuse in Texas?", options: ["Post about it on social media", "The Texas Abuse Hotline at 1-800-252-5400, open 24 hours a day, or 911 and local law enforcement if a child is in immediate danger", "Only a church committee", "Only after you are completely sure it is true"], answer: 1, why: "You do not need proof. Reasonable cause is enough, and the investigators decide what is true." },
      { q: "Warning signs in a child, such as a sudden change in behavior or fear of a certain person or place, are:", options: ["Proof that abuse has happened", "Never worth paying attention to", "A reason to pay close attention, to listen and to report a concern. They can have many causes and are not proof", "Only found in older children"], answer: 2, why: "Signs are not proof. Your role is to notice, care and report, never to investigate or to accuse." },
      { q: "Which is the right way to communicate with children outside of class?", options: ["Private text messages or social media messages with a child", "Through parents or in group channels that parents can see, never in private one-on-one messages, and no one-on-one rides or visits", "Gifts and special outings for a favorite child", "Whatever the child prefers"], answer: 1, why: "Private contact and special treatment are classic grooming patterns. Keep all contact open, in groups and visible to parents." },
    ],
  };
});
