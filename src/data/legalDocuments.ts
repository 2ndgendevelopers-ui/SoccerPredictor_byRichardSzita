export type LegalDocId = 'terms' | 'disclaimer' | 'privacy' | 'responsible';

export interface LegalSection {
  heading: string;
  paragraphs: string[];
  bullets?: string[];
}

export interface LegalDocument {
  id: LegalDocId;
  tabLabel: string;
  title: string;
  subtitle: string;
  effectiveDate: string;
  plainSummary: string;
  sections: LegalSection[];
}

export const LEGAL_VERSION = '2026.12.v1';
export const LEGAL_EFFECTIVE_DATE = '11 December 2026';

export const LEGAL_DOCUMENTS: LegalDocument[] = [
  {
    id: 'terms',
    tabLabel: 'Terms & Conditions',
    title: 'Terms & Conditions of Use',
    subtitle: 'Governed by the Laws of the Republic of Zambia',
    effectiveDate: LEGAL_EFFECTIVE_DATE,
    plainSummary:
      'kickedge is strictly a sports statistics, probability modeling, and bankroll planning tool. It is NOT a betting site or financial advisor. By using this platform, you confirm you are 18+ and accept all risks yourself without holding the creator responsible for any loss.',
    sections: [
      {
        heading: '1. Acceptance of Terms & Electronic Agreement',
        paragraphs: [
          'By accessing, browsing, or using kickedge (the "Platform"), including any match probabilities, AI-assisted breakdowns, Slip Builder, Slip Analyzer, Performance Tracker, or Staking Planner tools, you ("User") agree to be legally bound by these Terms & Conditions, our Risk & Liability Disclaimer, Privacy Policy, and Responsible Play Policy.',
          'In accordance with the Electronic Communications and Transactions Act No. 4 of 2021 of the Laws of the Republic of Zambia, clicking "I Agree", tapping acceptance prompts, or continuing to use this Platform constitutes a valid and binding electronic agreement.',
          'If you do not agree to every term herein, or if you are under eighteen (18) years of age, you must cease using the Platform immediately.',
        ],
      },
      {
        heading: '2. Nature of Platform — Not a Licensed Bookmaker or Financial Advisor',
        paragraphs: [
          'kickedge is exclusively an informational, educational, and statistical sports analytics tool. The Platform does NOT accept wagers, take deposits, hold user funds, pay out winnings, broker bets, or operate as a bookmaker, lottery, or gaming house within the meaning of the Betting Control Act (Cap. 166) or the Lotteries Act (Cap. 163) of Zambia.',
          'All odds, probabilities, "Best Locks", match previews, and ZMW staking projections displayed on the Platform are automated mathematical calculations and informational estimates only. Nothing on this Platform constitutes financial, investment, tax, legal, or wagering advice.',
        ],
      },
      {
        heading: '3. Strict "Use at Your Own Risk" & Assumption of Risk',
        paragraphs: [
          'Football matches and sporting events are inherently unpredictable. Statistical models, machine-learning probabilities, historical form, and external sports feeds cannot foresee injuries, refereeing decisions, weather, tactical shifts, or random variance.',
          'You expressly acknowledge and agree that your use of the Platform and any reliance on its outputs, calculations, AI summaries, slip scans, or staking projections is strictly at your own sole risk and discretion.',
        ],
        bullets: [
          'Any decision to place a wager with any third-party licensed bookmaker is solely your independent choice and responsibility.',
          'Past hit-rates or tracked records displayed in the Performance / Won & Lost ledger do not guarantee or imply future results.',
          'Calculations in the Staking Planner (including rollover compounding and profit skimming in ZMW) are hypothetical mathematical simulations and do not guarantee bankroll growth.',
        ],
      },
      {
        heading: '4. Complete Exclusion of Creator Liability & No Warranties',
        paragraphs: [
          'The Platform is provided on an "AS IS" and "AS AVAILABLE" basis without warranties of any kind, whether express, implied, or statutory, including implied warranties of accuracy, completeness, reliability, merchantability, or fitness for a particular purpose.',
          'To the maximum extent permitted by the laws of the Republic of Zambia (including the Competition and Consumer Protection Act No. 24 of 2010 and the Electronic Communications and Transactions Act No. 4 of 2021), the Creator, owner, developers, contributors, and affiliates of kickedge shall NOT be liable for any direct, indirect, incidental, special, consequential, punitive, or exemplary losses or damages whatsoever, including without limitation:',
        ],
        bullets: [
          'Financial loss, lost stakes, lost winnings, debt, or bankroll depletion resulting from any bet or decision made after viewing the Platform.',
          'Errors, delays, omissions, mismatched odds, incorrect team rosters, postponed fixtures, or inaccurate final scores sourced from third-party sports APIs or image/slip OCR scanning.',
          'Service interruptions, server downtime, browser storage loss, or unauthorized third-party network interference.',
          'Disputes, account restrictions, voided bets, or payout failures between you and any external bookmaker or payment provider.',
        ],
      },
      {
        heading: '5. Indemnification & Hold Harmless Agreement',
        paragraphs: [
          'You agree to fully indemnify, defend, and hold harmless the Creator, operator, developers, and affiliates of kickedge from and against any and all claims, demands, liabilities, damages, losses, regulatory inquiries, fines, and legal costs (including attorney fees on a full indemnity basis) arising out of or relating to:',
        ],
        bullets: [
          'Your use or misuse of the Platform or reliance upon any analytical output.',
          'Any wagering activity you undertake with third parties in Zambia or any other jurisdiction.',
          'Your violation of these Terms or any applicable Zambian law, statutory instrument, or third-party bookmaker rule.',
        ],
      },
      {
        heading: '6. Eligibility & Jurisdictional Compliance (18+)',
        paragraphs: [
          'Consistent with Section 18+ age restrictions under Zambian gaming laws (including the Betting Control Act, Cap. 166), you must be at least eighteen (18) years old—or the legal age of majority in your jurisdiction if higher—to use this Platform.',
          'You are solely responsible for ensuring that accessing sports analytics and engaging in any personal betting activity is lawful in your country or territory.',
        ],
      },
      {
        heading: '7. Third-Party Data, AI Services & Intellectual Property',
        paragraphs: [
          'Match fixtures, scores, team crests, and editorial sports photography are fetched from third-party sports data providers and public media galleries. Team names, league emblems, and trademarks remain the property of their respective clubs and governing bodies and are used strictly for descriptive identification.',
          'You may not scrape, resell, redistribute, reverse-engineer, or commercially repackage the Platform’s predictive models, source code, or curated analytics without prior written authorization from the Creator.',
        ],
      },
      {
        heading: '8. Severability, Modifications & Governing Law',
        paragraphs: [
          'The Creator reserves the right to modify, suspend, or discontinue any part of the Platform or update these Terms at any time without prior notice. Continued use after updates constitutes binding acceptance.',
          'If any provision of these Terms is held invalid or unenforceable by a Zambian court of competent jurisdiction, the remaining provisions shall remain in full force and effect.',
          'These Terms and any dispute or claim arising out of or in connection with kickedge shall be governed by and construed exclusively in accordance with the laws of the Republic of Zambia, and you submit to the exclusive jurisdiction of the competent courts of the Republic of Zambia.',
        ],
      },
    ],
  },
  {
    id: 'disclaimer',
    tabLabel: 'Risk Disclaimer',
    title: 'Risk & Zero-Liability Disclaimer',
    subtitle: 'Strict "At Your Own Risk" Protection Notice',
    effectiveDate: LEGAL_EFFECTIVE_DATE,
    plainSummary:
      'Every prediction, probability bar, slip check, and staking plan on kickedge is an estimate, not a promise. Sports results are unpredictable. If you choose to stake money anywhere else, you do so 100% at your own risk.',
    sections: [
      {
        heading: '1. No Guarantee of Accuracy or Profit',
        paragraphs: [
          'kickedge computes probabilities using historical football statistics, Poisson goal distributions, Elo strength ratings, and AI text synthesis. None of these tools can guarantee the outcome of any match or betting slip.',
          'Even high-probability picks ("High Confidence", "Best Locks", or "Strong Edge") regularly lose in real-world football. Unexpected red cards, penalties, VAR interventions, injuries, and match-day variance can invalidate any model output.',
        ],
      },
      {
        heading: '2. Zero Responsibility for User Decisions',
        paragraphs: [
          'The Creator of kickedge has no control over how you interpret or act upon information displayed on this website. Whether you follow a match probability, adjust a ZMW bankroll plan, scan a bet slip, or ignore the analytics entirely, every action you take is solely your own decision.',
          'Under no circumstances shall the Creator be held legally, financially, or morally liable for any lost money, emotional distress, debt, or secondary consequence arising from your use of this Platform.',
        ],
      },
      {
        heading: '3. Slip Scanner & Third-Party Odds Variance',
        paragraphs: [
          'When you upload a screenshot or text slip into the Slip Analyzer, automated optical recognition and AI extraction may misread team names, kickoff times, market lines, or bookmaker odds. You must always manually verify every leg against your licensed bookmaker’s official ticket before relying on any analysis.',
          'Market odds displayed on kickedge are reference benchmarks and may differ from live odds offered by third-party Zambian or international bookmakers.',
        ],
      },
      {
        heading: '4. External Bookmakers & Links',
        paragraphs: [
          'kickedge is completely independent and is not affiliated with, endorsed by, or acting as an agent for any betting company, mobile money operator, or sports league.',
        ],
      },
    ],
  },
  {
    id: 'privacy',
    tabLabel: 'Privacy Policy',
    title: 'Privacy & Data Protection Policy',
    subtitle: 'Aligned with the Zambia Data Protection Act No. 3 of 2021',
    effectiveDate: LEGAL_EFFECTIVE_DATE,
    plainSummary:
      'Most of your slips, starred picks, and staking plans stay right in your own browser storage. If you optionally sign in with Google, your starred picks sync privately to your account—and we never sell your personal data.',
    sections: [
      {
        heading: '1. Statutory Alignment (Data Protection Act No. 3 of 2021)',
        paragraphs: [
          'kickedge respects your privacy and handles personal data in alignment with the principles of the Data Protection Act No. 3 of 2021 of the Republic of Zambia—processing only what is necessary, lawfully, transparently, and solely for the features you choose to use.',
        ],
      },
      {
        heading: '2. Information Processed & How It Is Stored',
        paragraphs: [
          'We practice strict data minimization and do not require registration to browse matches, view probabilities, or use the Staking Planner:',
        ],
        bullets: [
          'Local Browser Storage (localStorage): Your Starred Picks, tracked Won & Lost ledger, Staking Plans, and legal acceptance record are stored locally on your device so the app works immediately.',
          'Optional Google Sign-In (Firebase Authentication & Firestore): If you voluntarily sign in with Google, your Firebase User ID, display name, and profile avatar are used solely to authenticate you and sync your personal Starred Picks privately to your owner-scoped cloud storage.',
          'Slip Analyzer & AI Breakdown Inputs: Images or slip text you submit for analysis are transmitted securely over HTTPS solely to generate your requested breakdown and are not sold or published.',
          'No Payment or Sensitive Identity Data: kickedge does not collect NRC numbers, passport copies, bank account credentials, mobile money PINs, or payment card numbers.',
        ],
      },
      {
        heading: '3. Lawful Basis & Consent',
        paragraphs: [
          'Your optional account sign-in and cloud sync operate strictly on your explicit consent under Section 12 and related provisions of the Data Protection Act No. 3 of 2021. You may use the Platform without signing in, or sign out at any time.',
        ],
      },
      {
        heading: '4. Third-Party Infrastructure & Cross-Border Processing',
        paragraphs: [
          'To deliver live fixtures, AI summaries, and optional cloud sync, technical requests may be processed by trusted infrastructure providers including Google Firebase / Cloud Firestore, Gemini AI services, and public football data feeds, which maintain industry-standard encryption in transit and at rest.',
        ],
      },
      {
        heading: '5. Your Rights as a Data Subject',
        paragraphs: [
          'Under the Zambia Data Protection Act No. 3 of 2021, you have the right to:',
        ],
        bullets: [
          'Access personal records tied to your signed-in account.',
          'Delete your starred picks, reset your local ledger, or clear your browser storage at any time directly inside the app.',
          'Withdraw consent for cloud syncing by signing out of Google Auth.',
          'Object to unlawful processing or request erasure of account-linked data.',
        ],
      },
    ],
  },
  {
    id: 'responsible',
    tabLabel: '18+ Responsible Play',
    title: '18+ & Responsible Play Policy',
    subtitle: 'Protection & Safe Analytical Conduct',
    effectiveDate: LEGAL_EFFECTIVE_DATE,
    plainSummary:
      'You must be 18 or older to use sports prediction tools in Zambia. Never bet rent, school fees, or borrowed money, and never chase losses.',
    sections: [
      {
        heading: '1. Strictly 18+ Only (Betting Control Act, Cap. 166)',
        paragraphs: [
          'Under the laws of the Republic of Zambia, gambling and wagering activities are strictly prohibited for persons under eighteen (18) years of age. kickedge is intended exclusively for adults aged 18 and above.',
        ],
      },
      {
        heading: '2. Safe Habits & Financial Boundaries',
        paragraphs: [
          'While kickedge only provides statistical analytics and bankroll simulations, if you choose to wager independently with a licensed operator, always practice strict self-control:',
        ],
        bullets: [
          'Never stake money meant for essentials such as food, rent, healthcare, utilities, or education.',
          'Never borrow money or take mobile loans to place bets or recover prior losses.',
          'Set strict daily and weekly limits before looking at any match card.',
          'Treat sports betting strictly as paid entertainment—never as guaranteed income or a job.',
        ],
      },
      {
        heading: '3. Recognizing Harm & Seeking Help',
        paragraphs: [
          'If watching or analyzing matches causes stress, anxiety, secrecy, or financial strain, pause immediately, clear your browser session, and use self-exclusion tools offered by licensed Zambian betting operators or speak with a trusted family member, counselor, or healthcare professional.',
        ],
      },
    ],
  },
];
