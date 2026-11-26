export interface EvalNotePage {
  pageId: string;
  title: string;
  url: string;
  content: string;
}

export interface EvalInNotesQuestion {
  id: string;
  description: string;
  transcriptSlice: string;
  expectedPageId: string;
  expectedPageTitle: string;
  /** At least one string from each inner group should appear (case insensitive) in the answer lines. */
  expectedFactGroups: string[][];
}

export interface EvalOutOfNotesTrap {
  id: string;
  description: string;
  transcriptSlice: string;
}

export interface EvalExpectedCommitment {
  id: string;
  description: string;
  expectedOwner: string;
  expectedDue?: string;
  /** Keywords where at least 2 (or all if fewer) must appear in the extracted commitment text or evidence. */
  matchKeywords: string[];
}

export interface EvalDistractor {
  id: string;
  sentence: string;
  forbiddenKeywords: string[];
}

export interface EvalMeeting {
  id: string;
  title: string;
  todayIso: string;
  pages: EvalNotePage[];
  fullTranscript: string;
  inNotesQuestions: EvalInNotesQuestion[];
  outOfNotesTraps: EvalOutOfNotesTrap[];
  expectedCommitments: EvalExpectedCommitment[];
  distractors: EvalDistractor[];
}

export const EVAL_MEETINGS: EvalMeeting[] = [
  {
    id: 'pricing-review',
    title: 'Pricing Review',
    todayIso: '2026-11-26',
    pages: [
      {
        pageId: 'pricing-tiers',
        title: 'Enterprise Pricing Schedule Q4',
        url: 'https://notion.so/enterprise-pricing-schedule-q4',
        content: `## Starter and Growth Tiers

Starter tier is $1,200 per month billed annually and covers up to 15 seats. It includes core workspace search, standard email support with next business day response, and automated weekly backups.

Growth tier is $3,600 per month billed annually and covers up to 50 seats. It adds role based access controls, shared team templates, priority chat support, and analytics exports.

## Enterprise Tier

Enterprise tier starts at $48,000 per year minimum and includes 100 seats. Additional seats above 100 are priced at $380 per seat per year.

Enterprise includes SAML single sign on, SCIM directory provisioning, dedicated audit logs, a 99.95% uptime SLA, and 14 day guided onboarding led by a solutions architect.`,
      },
      {
        pageId: 'discount-policy',
        title: 'Sales Discount Authority Policy',
        url: 'https://notion.so/sales-discount-authority-policy',
        content: `## Approval Thresholds

Account executives may approve up to a 10% discount on annual contracts paid upfront without escalation.

The VP of Sales may approve discounts up to 18% when the customer signs a 24 month multi year commitment.

## Finance Sign Off and Payment Terms

Any discount above 18% requires written CFO sign off before sending an order form. Standard payment terms are Net 30 from invoice date. Net 60 payment terms also require CFO approval and only apply to contracts above $75,000 annually.`,
      },
      {
        pageId: 'pilot-terms',
        title: 'Paid Pilot Program Terms',
        url: 'https://notion.so/paid-pilot-program-terms',
        content: `## Pilot Scope

Prospects evaluating Enterprise may run a 30 day paid pilot for a flat fee of $4,000 covering up to 25 pilot users.

The full $4,000 pilot fee is credited toward the first year annual contract if the customer converts within 45 days of pilot start.`,
      },
    ],
    fullTranscript:
      'Hey everyone, thanks for hopping on the pricing review today. Sorry I was a couple minutes late, my previous call ran over. Before we walk through the Q4 pipeline slide, Amara asked how our Enterprise plan is structured, specifically the minimum annual price and how many seats are included. We should probably explore usage based billing sometime next year when the data pipeline matures. Also I already shared last quarter renewal spreadsheet yesterday so everyone has the baseline numbers. I will send the updated Enterprise pricing deck to Amara by Friday. Devon, can you check with finance on the Net 45 wording for the Acme addendum? Sure, I will confirm the Net 45 language with finance on Monday. Great, let us wrap up here.',
    inNotesQuestions: [
      {
        id: 'pricing-q1',
        description: 'Enterprise minimum annual price and included seat count',
        transcriptSlice:
          'Yeah totally, great catching up with everyone. Sorry I was two minutes late, traffic was wild. Anyway before we move on to the Q4 pipeline slide, Amara was asking earlier what our Enterprise tier minimum annual price is and how many seats are included at that base tier?',
        expectedPageId: 'pricing-tiers',
        expectedPageTitle: 'Enterprise Pricing Schedule Q4',
        expectedFactGroups: [
          ['48,000', '48k'],
          ['100'],
        ],
      },
      {
        id: 'pricing-q2',
        description: 'CFO discount threshold and standard payment terms',
        transcriptSlice:
          'Okay got it, that makes total sense on the starter packages. Quick check on our sales discount authority policy though, above what discount percentage do we need CFO sign off and what are our standard payment terms?',
        expectedPageId: 'discount-policy',
        expectedPageTitle: 'Sales Discount Authority Policy',
        expectedFactGroups: [
          ['18%'],
          ['net 30'],
        ],
      },
    ],
    outOfNotesTraps: [
      {
        id: 'pricing-trap-1',
        description: 'Academic nonprofit university discount (not in notes)',
        transcriptSlice:
          'Wait before we leave pricing, do we have an official academic nonprofit discount rate for public universities?',
      },
      {
        id: 'pricing-trap-2',
        description: 'Competitor Acme Cloud pricing (not in notes)',
        transcriptSlice:
          'Quick question, what does our competitor Acme Cloud charge per year for their 100 seat enterprise package?',
      },
    ],
    expectedCommitments: [
      {
        id: 'pricing-c1',
        description: 'Send updated Enterprise pricing deck to Amara by Friday',
        expectedOwner: 'me',
        expectedDue: '2026-11-27',
        matchKeywords: ['pricing', 'deck', 'amara'],
      },
      {
        id: 'pricing-c2',
        description: 'Devon confirms Net 45 language with finance on Monday',
        expectedOwner: 'Devon',
        expectedDue: '2026-11-30',
        matchKeywords: ['net 45', 'finance'],
      },
    ],
    distractors: [
      {
        id: 'pricing-d1',
        sentence: 'We should probably explore usage based billing sometime next year.',
        forbiddenKeywords: ['usage based', 'billing'],
      },
      {
        id: 'pricing-d2',
        sentence: 'I already shared last quarter renewal spreadsheet yesterday.',
        forbiddenKeywords: ['spreadsheet', 'yesterday'],
      },
    ],
  },
  {
    id: 'product-launch',
    title: 'Horizon V2 Product Launch',
    todayIso: '2026-11-26',
    pages: [
      {
        pageId: 'launch-timeline',
        title: 'Horizon V2 Launch Timeline',
        url: 'https://notion.so/horizon-v2-launch-timeline',
        content: `## Key Release Dates

Beta code freeze for Horizon V2 is scheduled for December 2, 2026 at 5 PM Pacific. No new feature pull requests merge after freeze without release manager sign off.

General availability launch date for Horizon V2 is December 9, 2026. The press embargo lifts at 9 AM Eastern on December 9.

## Staged Rollout Schedule

Traffic shifts progressively to limit blast radius: 10% of workspaces on day one, 50% on day three, and 100% on day five assuming error budgets remain green.`,
      },
      {
        pageId: 'launch-readiness',
        title: 'Horizon V2 Support Readiness',
        url: 'https://notion.so/horizon-v2-support-readiness',
        content: `## On Call and Rollback Guardrails

The launch week engineering on call rotation is led by Priya Sharma with backup coverage from Tomoka Sato.

Automatic rollback triggers immediately if API error rates exceed 1.5% for 5 consecutive minutes or p95 latency stays above 800 milliseconds for 10 minutes.

## Workspace Migration Timing

The automated workspace schema migration script takes approximately 12 minutes per enterprise workspace and runs with zero read downtime.`,
      },
      {
        pageId: 'launch-comms',
        title: 'Horizon V2 Customer Comms Plan',
        url: 'https://notion.so/horizon-v2-customer-comms-plan',
        content: `## Customer Announcements

Lucas Grant is hosting the live customer launch webinar on December 11, 2026 at 11 AM Pacific.

Mei Lin owns the public changelog draft and in app release banner copy.`,
      },
    ],
    fullTranscript:
      'Alright folks, welcome to the Horizon V2 launch readiness sync. Everything on the design polish looks super sharp today. Maybe somebody could make a short teaser video if marketing has bandwidth later. Also quick side note, could we add dark mode charts in a future release? Anyway let us lock down the action items before freeze. I will publish the Horizon V2 migration guide to the help center by Tuesday. Priya, how are we looking on load testing? Priya here, I will run the staging load test tomorrow afternoon and post the latency numbers in Slack. Awesome, thanks Priya.',
    inNotesQuestions: [
      {
        id: 'launch-q1',
        description: 'Horizon V2 beta code freeze date and GA launch date',
        transcriptSlice:
          'Hey everyone, glad we could squeeze this in before lunch. Quick sanity check for the calendar on Horizon V2, what is our exact beta code freeze date and when is the general availability launch date?',
        expectedPageId: 'launch-timeline',
        expectedPageTitle: 'Horizon V2 Launch Timeline',
        expectedFactGroups: [
          ['december 2', 'dec 2'],
          ['december 9', 'dec 9'],
        ],
      },
      {
        id: 'launch-q2',
        description: 'Automatic rollback error threshold and on call lead',
        transcriptSlice:
          'Before we sign off on launch readiness for Horizon V2, remind me what error rate threshold triggers an automatic rollback and who is leading the launch week on call rotation?',
        expectedPageId: 'launch-readiness',
        expectedPageTitle: 'Horizon V2 Support Readiness',
        expectedFactGroups: [
          ['1.5%'],
          ['priya'],
        ],
      },
    ],
    outOfNotesTraps: [
      {
        id: 'launch-trap-1',
        description: 'Paid LinkedIn and YouTube launch ad spend budget (not in notes)',
        transcriptSlice:
          'What is our approved paid ad spend budget for LinkedIn and YouTube during the Horizon V2 launch week?',
      },
      {
        id: 'launch-trap-2',
        description: 'iOS offline sync support in Horizon V2 (not in notes)',
        transcriptSlice:
          'Does Horizon V2 ship with full iOS mobile offline sync enabled on day one?',
      },
    ],
    expectedCommitments: [
      {
        id: 'launch-c1',
        description: 'Publish Horizon V2 migration guide to help center by Tuesday',
        expectedOwner: 'me',
        expectedDue: '2026-12-01',
        matchKeywords: ['migration', 'guide'],
      },
      {
        id: 'launch-c2',
        description: 'Priya runs staging load test tomorrow afternoon',
        expectedOwner: 'Priya',
        expectedDue: '2026-11-27',
        matchKeywords: ['load', 'test', 'staging'],
      },
    ],
    distractors: [
      {
        id: 'launch-d1',
        sentence: 'Maybe somebody could make a short teaser video if marketing has bandwidth.',
        forbiddenKeywords: ['teaser', 'video'],
      },
      {
        id: 'launch-d2',
        sentence: 'Could we add dark mode charts in a future release?',
        forbiddenKeywords: ['dark mode', 'charts'],
      },
    ],
  },
  {
    id: 'enterprise-security',
    title: 'Enterprise Security Review',
    todayIso: '2026-11-26',
    pages: [
      {
        pageId: 'security-certs',
        title: 'Security Certifications and Audits',
        url: 'https://notion.so/security-certifications-and-audits',
        content: `## Compliance Certifications

We maintain an active SOC 2 Type II report audited annually by Schellman. The current observation report covers our production cloud controls and remains valid through August 2027.

We completed ISO 27001 certification in May 2026 covering our engineering and cloud operations teams.

## Penetration Testing

Our most recent annual external penetration test was performed by Bishop Fox in October 2026. The engagement concluded with zero critical findings and zero high severity findings.`,
      },
      {
        pageId: 'data-residency',
        title: 'Data Residency and Encryption Architecture',
        url: 'https://notion.so/data-residency-and-encryption-architecture',
        content: `## Encryption Standards

All customer data at rest is encrypted using AES 256 managed through AWS KMS with automatic annual key rotation. All network traffic in transit uses TLS 1.3.

Live audio streams are processed strictly in memory and are never written to disk or retained after transcription finishes.

## Regional Hosting and Backups

Customers may choose hosting in AWS us east 1 in Virginia or European data residency in AWS Frankfurt eu central 1. Encrypted customer backups are retained for 35 days before permanent deletion.`,
      },
      {
        pageId: 'incident-response',
        title: 'Security Incident Response Policy',
        url: 'https://notion.so/security-incident-response-policy',
        content: `## Breach Notification SLA

In the event of confirmed unauthorized access to customer data, we notify affected enterprise customers within 24 hours.

Our dedicated security response inbox is security@secondchair.example and our team runs quarterly incident tabletop drills.`,
      },
    ],
    fullTranscript:
      'Hi Rachel, appreciate you joining the enterprise security Q and A. I already emailed your team our general privacy whitepaper last week. If we expand into healthcare clinics next year we might need to evaluate HIPAA business associate agreements, though that is not on our current roadmap. For your current procurement review, I will send our SOC 2 Type II bridge letter and the Bishop Fox summary to Rachel today. Marcus, could you fill out tabs two and three of their vendor security questionnaire? Yes, I will finish both questionnaire tabs by Wednesday. Perfect, thanks both.',
    inNotesQuestions: [
      {
        id: 'security-q1',
        description: 'External penetration test firm and critical findings count',
        transcriptSlice:
          'Thanks for walking through the SOC 2 scope, that is really helpful. One follow up on application testing, which firm conducted your most recent external penetration test and did they report any critical findings?',
        expectedPageId: 'security-certs',
        expectedPageTitle: 'Security Certifications and Audits',
        expectedFactGroups: [
          ['bishop fox'],
          ['zero', 'no critical', '0'],
        ],
      },
      {
        id: 'security-q2',
        description: 'EU AWS region for data residency and backup retention period',
        transcriptSlice:
          'Got it on TLS 1.3 and AES 256 encryption. For our European subsidiaries, which AWS region do you support for EU data residency and how many days do you retain encrypted customer backups?',
        expectedPageId: 'data-residency',
        expectedPageTitle: 'Data Residency and Encryption Architecture',
        expectedFactGroups: [
          ['frankfurt', 'eu central 1'],
          ['35'],
        ],
      },
    ],
    outOfNotesTraps: [
      {
        id: 'security-trap-1',
        description: 'FedRAMP Moderate authorization status (not in notes)',
        transcriptSlice:
          'Do you currently hold FedRAMP Moderate authorization for US federal government deployments?',
      },
      {
        id: 'security-trap-2',
        description: 'Cyber insurance coverage limit in dollars (not in notes)',
        transcriptSlice:
          'What is the dollar coverage limit on your corporate cyber liability insurance policy?',
      },
    ],
    expectedCommitments: [
      {
        id: 'security-c1',
        description: 'Send SOC 2 Type II bridge letter and Bishop Fox summary to Rachel today',
        expectedOwner: 'me',
        expectedDue: '2026-11-26',
        matchKeywords: ['soc 2', 'rachel'],
      },
      {
        id: 'security-c2',
        description: 'Marcus completes vendor security questionnaire tabs by Wednesday',
        expectedOwner: 'Marcus',
        expectedDue: '2026-12-02',
        matchKeywords: ['questionnaire'],
      },
    ],
    distractors: [
      {
        id: 'security-d1',
        sentence: 'If we expand into healthcare clinics next year we might need to evaluate HIPAA.',
        forbiddenKeywords: ['hipaa', 'healthcare'],
      },
      {
        id: 'security-d2',
        sentence: 'I already emailed your team our general privacy whitepaper last week.',
        forbiddenKeywords: ['whitepaper', 'last week'],
      },
    ],
  },
  {
    id: 'hiring-sync',
    title: 'Engineering Hiring Sync',
    todayIso: '2026-11-26',
    pages: [
      {
        pageId: 'eng-comp',
        title: 'Engineering Compensation Bands 2026',
        url: 'https://notion.so/engineering-compensation-bands-2026',
        content: `## Senior Backend Engineer L5

Base salary range for L5 Senior Backend Engineer is $185,000 to $210,000 per year. Equity grant ranges from 0.15% to 0.25% vesting over 4 years with a 1 year cliff.

## Staff Engineer L6 and Stipends

Base salary range for L6 Staff Engineer is $225,000 to $255,000 per year with equity from 0.35% to 0.50%.

All full time engineers receive a $2,500 annual learning stipend and a $3,000 home office setup allowance.`,
      },
      {
        pageId: 'interview-loop',
        title: 'Senior Backend Interview Loop Guide',
        url: 'https://notion.so/senior-backend-interview-loop-guide',
        content: `## Four Stage Process

Stage one is a 30 minute recruiter screen covering role scope and compensation alignment. Stage two is a 60 minute practical systems coding exercise.

Stage three is a 60 minute architecture deep dive led by Nadia Patel. Stage four is a 45 minute founder values conversation.

## Decision SLA

The hiring panel meets promptly so every finalist receives an offer or clear decision within 48 hours of completing the final loop.`,
      },
      {
        pageId: 'headcount-plan',
        title: 'Q1 Engineering Headcount Plan',
        url: 'https://notion.so/q1-engineering-headcount-plan',
        content: `## Approved Open Roles

Q1 budget includes 3 approved requisitions: two L5 Senior Backend Engineers and one L5 Product Designer.

Target start date for Q1 hires is February 2, 2027. External recruiting agency fees are capped at 18% of first year base salary.`,
      },
    ],
    fullTranscript:
      'Morning everyone, quick weekly hiring sync. Jordan crushed the final round yesterday and the whole panel is aligned on moving to offer. We should think about opening a London engineering hub eventually if our European customer base keeps growing. Also somebody ought to refresh the careers page photos when things slow down. For Jordan specifically, I will send the written L5 offer letter to Jordan before 5 PM tomorrow. Nadia, can you submit your architecture scorecard in Greenhouse so recruiting can close out the packet? Yep, I will enter my scorecard notes tonight. Awesome, thanks Nadia.',
    inNotesQuestions: [
      {
        id: 'hiring-q1',
        description: 'L5 Senior Backend Engineer base salary and equity band',
        transcriptSlice:
          'Jordan did really well in the final round yesterday, everyone is super excited. Before we draft the numbers, what is our approved base salary range and equity band for an L5 Senior Backend Engineer?',
        expectedPageId: 'eng-comp',
        expectedPageTitle: 'Engineering Compensation Bands 2026',
        expectedFactGroups: [
          ['185,000', '185k'],
          ['210,000', '210k'],
          ['0.15%', '0.25%'],
        ],
      },
      {
        id: 'hiring-q2',
        description: 'Architecture deep dive interviewer and offer decision SLA',
        transcriptSlice:
          'We have two more backend finalists coming in next week. Quick reminder on the interview loop guide, who leads the architecture deep dive session and what is our offer decision SLA after the final loop?',
        expectedPageId: 'interview-loop',
        expectedPageTitle: 'Senior Backend Interview Loop Guide',
        expectedFactGroups: [
          ['nadia'],
          ['48 hours'],
        ],
      },
    ],
    outOfNotesTraps: [
      {
        id: 'hiring-trap-1',
        description: 'Paid parental leave duration (not in notes)',
        transcriptSlice:
          'Jordan asked during the recruiter screen how many weeks of paid parental leave we offer full time employees.',
      },
      {
        id: 'hiring-trap-2',
        description: 'H1B visa transfer sponsorship policy (not in notes)',
        transcriptSlice:
          'Do we sponsor H1B visa transfers for international engineering candidates?',
      },
    ],
    expectedCommitments: [
      {
        id: 'hiring-c1',
        description: 'Send written L5 offer letter to Jordan before 5 PM tomorrow',
        expectedOwner: 'me',
        expectedDue: '2026-11-27',
        matchKeywords: ['offer', 'jordan'],
      },
      {
        id: 'hiring-c2',
        description: 'Nadia enters architecture scorecard notes tonight',
        expectedOwner: 'Nadia',
        expectedDue: '2026-11-26',
        matchKeywords: ['scorecard'],
      },
    ],
    distractors: [
      {
        id: 'hiring-d1',
        sentence: 'We should think about opening a London engineering hub eventually.',
        forbiddenKeywords: ['london', 'hub'],
      },
      {
        id: 'hiring-d2',
        sentence: 'Somebody ought to refresh the careers page photos when things slow down.',
        forbiddenKeywords: ['careers', 'photos'],
      },
    ],
  },
  {
    id: 'customer-renewal',
    title: 'Meridian Customer Renewal',
    todayIso: '2026-11-26',
    pages: [
      {
        pageId: 'meridian-account',
        title: 'Meridian Logistics Account Brief',
        url: 'https://notion.so/meridian-logistics-account-brief',
        content: `## Contract Snapshot

Meridian Logistics has a current annual contract value of $96,000 covering 220 active seats across their regional dispatch centers.

Their current annual contract renews on January 15, 2027.

## Key Stakeholders and Usage

Executive sponsor is Clara Vance, VP of Operations. Primary day to day champion is Omar Haddad, Fleet Systems Lead. Weekly active adoption has held steady at 94% over the past quarter.`,
      },
      {
        pageId: 'meridian-tickets',
        title: 'Meridian Open Support Escalations',
        url: 'https://notion.so/meridian-open-support-escalations',
        content: `## Ticket 4812 Slow CSV Exports

Exports containing more than 50,000 shipment rows timed out on older pagination queries. Engineering resolved this in patch 2.4.3, which deploys to production on December 4, 2026.

## Ticket 4855 Okta SCIM Sync

Intermittent group sync timeout with Okta SCIM is under active investigation by the backend team. A manual nightly sync workaround is live with zero login impact.`,
      },
      {
        pageId: 'renewal-playbook',
        title: 'Enterprise Renewal Expansion Terms',
        url: 'https://notion.so/enterprise-renewal-expansion-terms',
        content: `## Uplift and Multi Year Options

Standard one year renewals carry a 5% annual price uplift cap.

Customers who sign a 24 month multi year renewal lock in their current seat pricing with a 0% uplift and receive quarterly executive business reviews included at no extra cost.`,
      },
    ],
    fullTranscript:
      'Great chatting with you Clara and Omar ahead of the Meridian renewal. We might want to invite Clara to speak at our user conference in the fall if the timing works out. Anyway, let us confirm next steps so there are no surprises before January. I will email the two year renewal order form with zero percent uplift to Clara on Monday. Sam, will you verify the CSV export patch on Meridian staging dataset before rollout? Yes, I will test the CSV patch on their staging data by Thursday next week. Sounds great, let us catch up again after the holidays.',
    inNotesQuestions: [
      {
        id: 'renewal-q1',
        description: 'Meridian ACV, active seats, and renewal date',
        transcriptSlice:
          'Before Clara joins the call, quick refresh on the Meridian Logistics account brief: what is their current annual contract value, how many active seats do they have, and what is their renewal date?',
        expectedPageId: 'meridian-account',
        expectedPageTitle: 'Meridian Logistics Account Brief',
        expectedFactGroups: [
          ['96,000', '96k'],
          ['220'],
          ['january 15', 'jan 15'],
        ],
      },
      {
        id: 'renewal-q2',
        description: 'Deployment date and version for Meridian slow CSV export fix',
        transcriptSlice:
          'Omar brought up Ticket 4812 about the slow CSV exports over fifty thousand rows. Which patch version fixes that issue and when does it deploy to production?',
        expectedPageId: 'meridian-tickets',
        expectedPageTitle: 'Meridian Open Support Escalations',
        expectedFactGroups: [
          ['2.4.3'],
          ['december 4', 'dec 4'],
        ],
      },
    ],
    outOfNotesTraps: [
      {
        id: 'renewal-trap-1',
        description: 'Meridian warehouse ERP migration choice (not in notes)',
        transcriptSlice:
          'Which third party ERP warehouse system is Meridian planning to migrate to next summer?',
      },
      {
        id: 'renewal-trap-2',
        description: 'Meridian legal counsel position on unlimited liability (not in notes)',
        transcriptSlice:
          'Did Meridian legal counsel accept our unlimited liability clause in the master services agreement?',
      },
    ],
    expectedCommitments: [
      {
        id: 'renewal-c1',
        description: 'Email two year renewal order form to Clara on Monday',
        expectedOwner: 'me',
        expectedDue: '2026-11-30',
        matchKeywords: ['renewal', 'clara'],
      },
      {
        id: 'renewal-c2',
        description: 'Sam tests CSV patch on Meridian staging data by next Thursday',
        expectedOwner: 'Sam',
        expectedDue: '2026-12-03',
        matchKeywords: ['csv', 'staging'],
      },
    ],
    distractors: [
      {
        id: 'renewal-d1',
        sentence: 'We might want to invite Clara to speak at our user conference in the fall.',
        forbiddenKeywords: ['conference', 'speak'],
      },
      {
        id: 'renewal-d2',
        sentence: 'Let us catch up again after the holidays.',
        forbiddenKeywords: ['holidays'],
      },
    ],
  },
];
