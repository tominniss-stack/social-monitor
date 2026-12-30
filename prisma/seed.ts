import {
  PrismaClient,
  Platform,
  TriageStatus,
  PriorityLevel,
  CommentCategory,
  Sentiment,
  WorkspaceRole,
} from '@prisma/client';

const prisma = new PrismaClient();

/**
 * The seed DELETES every table before inserting demo data (M-8). Refuse unless it is
 * clearly safe: never in production, and never against a database that already holds
 * comments, unless SEED_ALLOW_RESET=1 (or --force) is given explicitly.
 */
async function assertSafeToReset() {
  const forced = process.env.SEED_ALLOW_RESET === '1' || process.argv.includes('--force');
  if (process.env.NODE_ENV === 'production' && !forced) {
    throw new Error('Refusing to seed: NODE_ENV=production. The seed wipes every table. Set SEED_ALLOW_RESET=1 to override.');
  }
  if (forced) return;
  const [comments, accounts] = await Promise.all([prisma.comment.count(), prisma.platformAccount.count()]);
  const looksSeeded = await prisma.platformAccount.count({
    where: { externalAccountId: { in: ['ig_biz_9928374102', 'fb_page_1092837465'] } },
  });
  // Re-seeding a database that only holds the demo accounts is fine; anything else needs consent.
  if ((comments > 0 || accounts > 0) && looksSeeded !== accounts) {
    throw new Error(
      `Refusing to seed: the database already has ${accounts} account(s) and ${comments} comment(s) that are not demo data. ` +
        'The seed wipes every table. Re-run with SEED_ALLOW_RESET=1 if you really want to reset it.'
    );
  }
}

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;
const ago = (ms: number) => new Date(Date.now() - ms);

// Unsplash photos of coffee, so the demo posts look like a coffee roaster's feed.
const photo = (id: string, w = 600) => `https://images.unsplash.com/photo-${id}?w=${w}&auto=format&fit=crop&q=80`;

async function main() {
  await assertSafeToReset();
  console.log('Seeding demo data (Fieldnote Coffee)...');

  // 1. Clean existing records
  await prisma.contentCluster.deleteMany();
  await prisma.triageOverride.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.llmUsageDay.deleteMany();
  await prisma.webhookEventLog.deleteMany();
  await prisma.commentTriage.deleteMany();
  await prisma.comment.deleteMany();
  await prisma.post.deleteMany();
  await prisma.platformAccount.deleteMany();
  await prisma.brandVoiceConfig.deleteMany();
  await prisma.membership.deleteMany();
  await prisma.workspace.deleteMany();

  // 1b. Default workspace + dev membership (D-17)
  const workspace = await prisma.workspace.create({
    data: { name: 'Fieldnote Coffee', slug: 'default' },
  });
  await prisma.membership.create({
    data: {
      workspaceId: workspace.id,
      email: process.env.DEV_USER_EMAIL || 'dev@localhost',
      role: WorkspaceRole.ADMIN,
    },
  });
  console.log('- workspace and ADMIN membership');

  // 2. Brand voice. Fieldnote Coffee is fictional: a small UK roaster that sells
  // beans online, runs a subscription, and supplies cafés and offices.
  await prisma.brandVoiceConfig.create({
    data: {
      id: 'default',
      workspaceId: workspace.id,
      brandName: 'Fieldnote Coffee',
      toneGuidelines:
        'Friendly and plain, like talking to a regular at the counter. UK spelling. Two or three sentences is usually enough. Use the person\'s first name. Never promise a delivery date, a restock date or a price in a public reply; send wholesale and office enquiries to the booking link.',
      prohibitedPhrases: ['best coffee in the UK', 'guaranteed next-day delivery', 'caffeine-free', 'no refunds'],
      signOffStyle: 'Cheers, the Fieldnote team',
      escalationRules:
        'Escalate allergic reactions, anything about a damaged or unsafe grinder or brewer, double charges or refunds over £100, and any mention of a chargeback or legal action.',
      // Demo-only links on the reserved .example TLD, so seeded drafts never point at a real domain.
      bookingUrl: 'https://fieldnote.example/wholesale',
      supportEmail: 'hello@fieldnote.example',
      docsUrl: 'https://fieldnote.example/brew-guides',
    },
  });
  console.log('- brand voice');

  // 3. Platform accounts (external IDs are fixed: e2e tests and the mock Graph use them)
  const fbAccount = await prisma.platformAccount.create({
    data: {
      platform: Platform.FACEBOOK,
      externalAccountId: 'fb_page_1092837465',
      name: 'Fieldnote Coffee',
      handle: '@FieldnoteCoffee',
      avatarUrl: photo('1514432324607-a09d9b4aefdd', 150),
      isActive: true,
      lastSyncedAt: new Date(),
      workspaceId: workspace.id,
    },
  });

  const igAccount = await prisma.platformAccount.create({
    data: {
      platform: Platform.INSTAGRAM,
      externalAccountId: 'ig_biz_9928374102',
      name: 'Fieldnote Coffee Roasters',
      handle: '@fieldnotecoffee',
      avatarUrl: photo('1514432324607-a09d9b4aefdd', 150),
      isActive: true,
      lastSyncedAt: new Date(),
      workspaceId: workspace.id,
    },
  });
  console.log('- 2 accounts (Facebook Page, Instagram)');

  // 4. Posts: 2 organic, 2 paid (dark) ads
  const post1 = await prisma.post.create({
    data: {
      accountId: igAccount.id,
      externalPostId: 'ig_post_88301',
      caption:
        'New on the shelf: Hambela from Guji, Ethiopia. Washed and roasted light. We get peach, bergamot and black tea in the cup. About 300 bags this year. How are you brewing it?',
      permalink: 'https://instagram.com/p/DB001',
      mediaType: 'IMAGE',
      mediaUrl: photo('1442512595331-e89e73853f31'),
      isPaidAd: false,
      publishedAt: ago(2 * DAY),
    },
  });

  const post2 = await prisma.post.create({
    data: {
      accountId: igAccount.id,
      externalPostId: 'ig_ad_88302',
      effectiveStoryId: 'story_dark_99201',
      caption:
        'Fresh coffee through your letterbox every two weeks. Roasted on Monday, posted on Tuesday, and you can pause or skip whenever you like. First bag half price.',
      permalink: 'https://instagram.com/p/DB002_ad',
      mediaType: 'VIDEO',
      mediaUrl: photo('1447933601403-0c6688de566e'),
      isPaidAd: true,
      publishedAt: ago(1 * DAY),
    },
  });

  const post3 = await prisma.post.create({
    data: {
      accountId: fbAccount.id,
      externalPostId: 'fb_post_77201',
      caption:
        'The roastery is open to visitors this Saturday, 9 till 2. Watch the roaster run, taste whatever we are cupping that week, and bring your own cup for 20p off.',
      permalink: 'https://facebook.com/FieldnoteCoffee/posts/77201',
      mediaType: 'CAROUSEL_ALBUM',
      mediaUrl: photo('1495474472287-4d71bcdd2085'),
      isPaidAd: false,
      publishedAt: ago(3 * DAY),
    },
  });

  const post4 = await prisma.post.create({
    data: {
      accountId: fbAccount.id,
      externalPostId: 'fb_ad_77202',
      effectiveStoryId: 'fb_dark_story_55102',
      caption:
        'Better coffee for your office. Fresh beans every week, a grinder on loan and a training session for your team. For offices of 10 to 200 people.',
      permalink: 'https://facebook.com/FieldnoteCoffee/posts/77202_ad',
      mediaType: 'IMAGE',
      mediaUrl: photo('1497935586351-b67a49e012bf'),
      isPaidAd: true,
      publishedAt: ago(4 * HOUR),
    },
  });
  console.log('- 4 posts (2 organic, 2 paid ads)');

  // 5. Comments and triage. External IDs, platforms and classifications are fixed
  // (tests rely on them); only the wording is demo copy.
  const commentsData = [
    // Sales lead on the Instagram subscription ad -> P1, draft ready
    {
      postId: post2.id,
      externalCommentId: 'comm_ig_001',
      authorName: 'Nina Kowalski',
      authorUsername: 'ninas.harrogate',
      authorExternalId: 'ext_user_401',
      body: 'We run a small café in Harrogate and get through about 6kg a week. Do you do wholesale? Would love to try a sample first.',
      publishedAt: ago(15 * MIN),
      triage: {
        status: TriageStatus.DRAFT_READY,
        priority: PriorityLevel.P1_CRITICAL,
        category: CommentCategory.LEAD_ENQUIRY,
        sentiment: Sentiment.POSITIVE,
        requiresHumanReply: true,
        aiReasoning: 'Café owner asking about wholesale for about 6 kg a week and wants samples.',
        topicTags: ['wholesale', 'cafe', 'samples'],
        aiDraftReply:
          'Hi Nina, thanks for getting in touch. We do, and we always send samples first. Book a quick call at https://fieldnote.example/wholesale and we will talk through what you need. Cheers, the Fieldnote team',
      },
    },
    // Double charge on the Facebook open-day post -> P1, escalated
    {
      postId: post3.id,
      externalCommentId: 'comm_fb_002',
      authorName: 'Gareth Hughes',
      authorUsername: 'garethhughes82',
      authorExternalId: 'ext_user_402',
      body: 'I have been charged twice for my subscription this month and nobody has answered my email from Monday. Can someone sort this out please?',
      publishedAt: ago(45 * MIN),
      triage: {
        status: TriageStatus.ESCALATED,
        priority: PriorityLevel.P1_CRITICAL,
        category: CommentCategory.COMPLAINT_SUPPORT,
        sentiment: Sentiment.NEGATIVE,
        requiresHumanReply: true,
        aiReasoning: 'Subscriber charged twice, with no reply to their email since Monday. Double charges are on the escalation list.',
        topicTags: ['billing', 'double-charge', 'subscription'],
        aiDraftReply:
          'Hi Gareth, sorry about this, and sorry nobody got back to you. We will refund the second payment. Could you send us a DM with your order number so we can find it straight away? Cheers, the Fieldnote team',
      },
    },
    // Question on the Facebook office ad -> P2, draft ready
    {
      postId: post4.id,
      externalCommentId: 'comm_fb_003',
      authorName: 'Fiona Mackenzie',
      authorUsername: 'fionamack',
      authorExternalId: 'ext_user_403',
      body: 'Do you have a decaf for offices? About a third of our team switch to decaf after lunch.',
      publishedAt: ago(2 * HOUR),
      triage: {
        status: TriageStatus.DRAFT_READY,
        priority: PriorityLevel.P2_HIGH,
        category: CommentCategory.PRODUCT_QUESTION,
        sentiment: Sentiment.NEUTRAL,
        requiresHumanReply: true,
        aiReasoning: 'Office buyer asking whether the office plan includes decaf.',
        topicTags: ['decaf', 'office'],
        aiDraftReply:
          'Hi Fiona, yes. Our decaf is a Colombian coffee decaffeinated with sugar cane, and you can add it to any office order in whatever split you like. Cheers, the Fieldnote team',
      },
    },
    // Brewing question on the new Instagram release -> P2, needs a reply (no draft)
    {
      postId: post1.id,
      externalCommentId: 'comm_ig_004',
      authorName: 'Hannah Lee',
      authorUsername: 'hannahlee.bakes',
      authorExternalId: 'ext_user_404',
      body: 'Would this work in a Moka pot or is it too light? I don\'t have a filter setup.',
      publishedAt: ago(3 * HOUR),
      triage: {
        status: TriageStatus.NEEDS_REPLY,
        priority: PriorityLevel.P2_HIGH,
        category: CommentCategory.PRODUCT_QUESTION,
        sentiment: Sentiment.NEUTRAL,
        requiresHumanReply: true,
        aiReasoning: 'Asking whether the new light roast suits a Moka pot.',
        topicTags: ['brewing', 'moka-pot', 'light-roast'],
        aiDraftReply: null,
      },
    },
    // Praise, answered from Comment Desk
    {
      postId: post1.id,
      externalCommentId: 'comm_ig_005',
      authorName: 'Marcus Reid',
      authorUsername: 'marcusreid_',
      authorExternalId: 'ext_user_405',
      body: 'Finished my last bag of the Guatemala at the weekend and it was lovely. Please bring it back!',
      publishedAt: ago(5 * HOUR),
      triage: {
        status: TriageStatus.ANSWERED,
        priority: PriorityLevel.P3_STANDARD,
        category: CommentCategory.PRAISE,
        sentiment: Sentiment.POSITIVE,
        requiresHumanReply: false,
        aiReasoning: 'Customer praising last season\'s Guatemala.',
        topicTags: ['praise', 'guatemala'],
        aiDraftReply: 'Thanks Marcus, glad you enjoyed it. We are hoping to buy from the same farm again this year.',
        respondedAt: ago(4 * HOUR),
        respondedBy: process.env.DEV_USER_EMAIL || 'dev@localhost',
      },
    },
    // Question answered from the Instagram app (picked up as a native reply)
    {
      postId: post2.id,
      externalCommentId: 'comm_ig_006',
      authorName: 'Elena Marsh',
      authorUsername: 'elenamarsh',
      authorExternalId: 'ext_user_406',
      body: 'Can I pause the subscription while I\'m away for three weeks in August?',
      publishedAt: ago(6 * HOUR),
      triage: {
        status: TriageStatus.ANSWERED,
        priority: PriorityLevel.P2_HIGH,
        category: CommentCategory.PRODUCT_QUESTION,
        sentiment: Sentiment.NEUTRAL,
        requiresHumanReply: true,
        aiReasoning: 'Subscriber asking how to pause deliveries for a holiday.',
        topicTags: ['subscription', 'pause'],
        aiDraftReply:
          'Hi Elena, yes. Go to your account, choose Subscription and pick the dates you are away. You will not be charged for the deliveries you skip.',
        respondedAt: ago(5 * HOUR),
        respondedBy: 'Native App (Meta)',
      },
    },
    // Friend tag on the open-day post -> no reply needed
    {
      postId: post3.id,
      externalCommentId: 'comm_fb_007',
      authorName: 'Joe Bradley',
      authorUsername: 'joe.bradley',
      authorExternalId: 'ext_user_407',
      body: 'Sam Okoro we should go on Saturday, it\'s round the corner from yours',
      publishedAt: ago(8 * HOUR),
      triage: {
        status: TriageStatus.UNREAD,
        priority: PriorityLevel.P3_STANDARD,
        category: CommentCategory.GENERAL_CHAT,
        sentiment: Sentiment.NEUTRAL,
        requiresHumanReply: false,
        aiReasoning: 'Tagging a friend about the open day. No reply needed.',
        topicTags: ['friend-tag', 'open-day'],
        aiDraftReply: null,
      },
    },
    // Sales lead on the Facebook office ad -> P1, draft ready
    {
      postId: post4.id,
      externalCommentId: 'comm_fb_008',
      authorName: 'Amira Haddad',
      authorUsername: 'amira.haddad',
      authorExternalId: 'ext_user_408',
      body: 'We\'re about 60 people in an office in Manchester. Roughly what would a weekly delivery plus the grinder cost?',
      publishedAt: ago(10 * HOUR),
      triage: {
        status: TriageStatus.DRAFT_READY,
        priority: PriorityLevel.P1_CRITICAL,
        category: CommentCategory.LEAD_ENQUIRY,
        sentiment: Sentiment.POSITIVE,
        requiresHumanReply: true,
        aiReasoning: 'Office manager asking for a rough price for 60 people, including the grinder.',
        topicTags: ['office', 'pricing', 'grinder'],
        aiDraftReply:
          'Hi Amira, thanks for asking. It mostly depends on how much coffee the team gets through, so the quickest way to a number is a 15-minute call: https://fieldnote.example/wholesale. Cheers, the Fieldnote team',
      },
    },
    // Spam, hidden on Meta and ignored
    {
      postId: post2.id,
      externalCommentId: 'comm_ig_009',
      authorName: 'Daily Cash Tips',
      authorUsername: 'cashtips_daily_99',
      authorExternalId: 'ext_bot_901',
      body: 'Want to make £500 a day from your phone? DM @quickcash_daily to find out how 💸💸',
      publishedAt: ago(12 * HOUR),
      isHidden: true,
      triage: {
        status: TriageStatus.IGNORED,
        priority: PriorityLevel.P4_LOW,
        category: CommentCategory.SPAM_TROLL,
        sentiment: Sentiment.NEUTRAL,
        requiresHumanReply: false,
        aiReasoning: 'Money-making spam from a bot account.',
        topicTags: ['spam'],
        aiDraftReply: null,
      },
    },
    // Emoji reaction, closed without a reply
    {
      postId: post1.id,
      externalCommentId: 'comm_ig_010',
      authorName: 'Chloe Martin',
      authorUsername: 'chloe.m',
      authorExternalId: 'ext_user_410',
      body: '😍☕️',
      publishedAt: ago(14 * HOUR),
      triage: {
        status: TriageStatus.ANSWERED,
        priority: PriorityLevel.P4_LOW,
        category: CommentCategory.GENERAL_CHAT,
        sentiment: Sentiment.POSITIVE,
        requiresHumanReply: false,
        aiReasoning: 'Emoji reaction. No reply needed.',
        topicTags: ['reaction'],
        aiDraftReply: null,
        respondedAt: ago(13 * HOUR),
        respondedBy: process.env.DEV_USER_EMAIL || 'dev@localhost',
      },
    },
    // Accessibility question on the open-day post -> P2, draft ready
    {
      postId: post3.id,
      externalCommentId: 'comm_fb_011',
      authorName: 'Ruth Campbell',
      authorUsername: 'ruthcampbell',
      authorExternalId: 'ext_user_411',
      body: 'Is the roastery step-free? I use a wheelchair and would love to come along.',
      publishedAt: ago(18 * HOUR),
      triage: {
        status: TriageStatus.DRAFT_READY,
        priority: PriorityLevel.P2_HIGH,
        category: CommentCategory.PRODUCT_QUESTION,
        sentiment: Sentiment.NEUTRAL,
        requiresHumanReply: true,
        aiReasoning: 'Accessibility question about visiting the roastery on the open day.',
        topicTags: ['open-day', 'accessibility'],
        aiDraftReply:
          'Hi Ruth, yes. Everything is on the ground floor and there is a ramp at the side door. We would love to see you on Saturday. Cheers, the Fieldnote team',
      },
    },
    // Chasing an unanswered enquiry on the office ad -> P2, needs a reply (no draft)
    {
      postId: post4.id,
      externalCommentId: 'comm_fb_012',
      authorName: 'Imran Qureshi',
      authorUsername: 'imranq',
      authorExternalId: 'ext_user_412',
      body: 'I filled in your office enquiry form last week and haven\'t heard anything back. Are you still taking on new customers?',
      publishedAt: ago(22 * HOUR),
      triage: {
        status: TriageStatus.NEEDS_REPLY,
        priority: PriorityLevel.P2_HIGH,
        category: CommentCategory.COMPLAINT_SUPPORT,
        sentiment: Sentiment.NEGATIVE,
        requiresHumanReply: true,
        aiReasoning: 'Possible office customer chasing an enquiry form that has had no reply for a week.',
        topicTags: ['enquiry-form', 'slow-reply'],
        aiDraftReply: null,
      },
    },
  ];

  // external id → internal id, so seeded clusters can reference real Comment rows
  const internalIdByExternal = new Map<string, string>();

  for (const c of commentsData) {
    const { triage, ...commentFields } = c;
    const comment = await prisma.comment.create({
      data: commentFields,
    });
    internalIdByExternal.set(comment.externalCommentId, comment.id);

    await prisma.commentTriage.create({
      data: {
        commentId: comment.id,
        ...triage,
        // Seeded rows represent untouched AI output, so the AI originals equal the current values.
        aiPriority: triage.priority,
        aiCategory: triage.category,
      },
    });
  }

  const ids = (...external: string[]) =>
    external.map((e) => internalIdByExternal.get(e)).filter((v): v is string => Boolean(v));
  console.log(`- ${commentsData.length} comments with triage`);

  // The reply Elena got from the Instagram app, so the thread shows a brand reply
  const parentComment = await prisma.comment.findUnique({
    where: { externalCommentId: 'comm_ig_006' },
  });
  if (parentComment) {
    await prisma.comment.create({
      data: {
        postId: parentComment.postId,
        parentCommentId: parentComment.id,
        externalCommentId: 'comm_ig_006_reply_brand',
        authorName: 'Fieldnote Coffee Roasters',
        authorUsername: 'fieldnotecoffee',
        authorExternalId: 'ig_biz_9928374102',
        body: 'Hi Elena, yes. Go to your account, choose Subscription and pick the dates you are away. You will not be charged for the deliveries you skip.',
        isFromBrand: true,
        publishedAt: ago(5 * HOUR),
      },
    });
    console.log('- 1 brand reply');
  }

  // 6. Content ideas (clusters)
  await prisma.contentCluster.create({
    data: {
      themeTitle: 'What wholesale and office coffee costs',
      summaryInsight:
        'Cafés and offices keep asking what wholesale or office coffee would cost, usually with their weekly volume or team size. Neither page gives a price, so every one of these needs a conversation.',
      suggestedContentAngle:
        'A post with rough monthly prices for a small café, an office of 20 and an office of 60, saying what is included (beans, grinder on loan, training). End with the wholesale booking link.',
      recommendedFormats: ['Instagram carousel', 'Facebook post', 'Price guide on the website'],
      commentCount: 2,
      sampleCommentIds: ids('comm_ig_001', 'comm_fb_008'),
      dateRangeStart: ago(30 * DAY),
      dateRangeEnd: new Date(),
    },
  });

  await prisma.contentCluster.create({
    data: {
      themeTitle: 'Brewing light roasts with the kit people have',
      summaryInsight:
        'People want to try the lighter coffees but are not sure they suit what they brew with at home, such as a Moka pot or a cafetière.',
      suggestedContentAngle:
        'A short video brewing the Hambela three ways (Moka pot, cafetière, pour-over), with the grind size and amount for each.',
      recommendedFormats: ['Instagram Reel', 'Brew guide page'],
      commentCount: 1,
      sampleCommentIds: ids('comm_ig_004'),
      dateRangeStart: ago(30 * DAY),
      dateRangeEnd: new Date(),
    },
  });

  await prisma.contentCluster.create({
    data: {
      themeTitle: 'Pausing and changing a subscription',
      summaryInsight: 'Subscribers ask how to pause, skip or change deliveries, usually just before a holiday.',
      suggestedContentAngle:
        'A 30-second screen recording of pausing a subscription, posted at the start of the summer holidays and pinned to the highlights.',
      recommendedFormats: ['Instagram Story', 'Email to subscribers', 'FAQ entry'],
      commentCount: 1,
      sampleCommentIds: ids('comm_ig_006'),
      dateRangeStart: ago(30 * DAY),
      dateRangeEnd: new Date(),
    },
  });
  console.log('- 3 content ideas');

  console.log('Done.');
}

main()
  .catch((e) => {
    console.error('Seeding failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
