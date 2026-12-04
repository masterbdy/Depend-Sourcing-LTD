import type {
  StructuredLessonBlueprint,
  TeacherCefrLevel,
  TeacherFocusArea,
  TeacherProgressState,
} from './englishTeacherTypes.js';

export const TEACHER_LEVEL_METADATA: Record<
  TeacherCefrLevel,
  { label: string; labelBn: string; minScore: number; descriptionBn: string }
> = {
  A1: {
    label: 'A1 · Beginner',
    labelBn: 'প্রাথমিক স্তর (A1)',
    minScore: 0,
    descriptionBn: 'দৈনন্দিন সহজ ইংরেজি শব্দ, মূল ক্রিয়া এবং ছোট বাক্য গঠন।',
  },
  A2: {
    label: 'A2 · Elementary',
    labelBn: 'মৌলিক স্তর (A2)',
    minScore: 30,
    descriptionBn: 'অতীত ও ভবিষ্যৎ কাল, দৈনন্দিন কথোপকথন এবং সাধারণ প্রশ্নোত্তর।',
  },
  B1: {
    label: 'B1 · Intermediate',
    labelBn: 'মধ্যম স্তর (B1)',
    minScore: 55,
    descriptionBn: 'অফিস ও ভ্রমণে সাবলীল বাক্য, জটিল সংযোগ শব্দ এবং সঠিক Preposition ব্যবহার।',
  },
  B2: {
    label: 'B2 · Upper-Intermediate',
    labelBn: 'উন্নত-মধ্যম স্তর (B2)',
    minScore: 76,
    descriptionBn: 'প্রফেশনাল মিটিং, মতামত প্রকাশ, শর্তমূলক বাক্য এবং প্রাকৃতিক ইংরেজি বাগধারা।',
  },
  C1: {
    label: 'C1 · Proficient',
    labelBn: 'দক্ষ স্তর (C1)',
    minScore: 90,
    descriptionBn: 'উচ্চতর প্রাঞ্জলতা, নেতৃত্বমূলক উপস্থাপনা এবং সূক্ষ্ম ব্যাকরণগত পরিপক্বতা।',
  },
};

export const STRUCTURED_ENGLISH_CURRICULUM: StructuredLessonBlueprint[] = [
  {
    id: 'diag_level_check_01',
    level: 'A1',
    stepNumber: 1,
    category: 'diagnostic',
    title: 'Speaking Level Assessment & Warm-Up',
    titleBn: 'ইংরেজি দক্ষতা যাচাই ও সূচনা',
    objectiveEn: 'Evaluate your current grammar, vocabulary, and spoken sentence fluency.',
    objectiveBn: 'আপনার বর্তমান ইংরেজি বলার স্তর (A1-C1) যাচাই করে ব্যক্তিগত পাঠ পরিকল্পনা তৈরি করা।',
    formulaOrRule: 'Subject + Verb + Object/Time (e.g., I work in Dhaka every day.)',
    ruleExplanationBn:
      'সহজ বাক্যে প্রথমে কর্তা (Subject), তারপর ক্রিয়া (Verb) এবং শেষে কাজের বিবরণ বা সময় বসাতে হয়।',
    keyVocabulary: [
      {
        word: 'routine',
        meaningBn: 'দৈনন্দিন নিয়ম / রুটিন',
        pronunciationBn: 'রুটিন',
        exampleEn: 'My morning routine starts at seven.',
      },
      {
        word: 'improve',
        meaningBn: 'উন্নতি করা',
        pronunciationBn: 'ইমপ্রুভ',
        exampleEn: 'I want to improve my spoken English.',
      },
    ],
    sampleSentences: [
      'I work at an office and practice English every morning.',
      'Yesterday I attended a short meeting with my team.',
    ],
    promptQuestionEn:
      'Tell me in two sentences: What is your name or role, and why do you want to improve your English?',
  },
  {
    id: 'a1_grammar_present_simple',
    level: 'A1',
    stepNumber: 2,
    category: 'grammar',
    title: 'Present Simple for Daily Habits',
    titleBn: 'দৈনন্দিন অভ্যাস ও কাজের Present Simple Tense',
    objectiveEn: 'Speak confidently about daily routines using correct subject-verb agreement.',
    objectiveBn: 'প্রতিদিনের কাজ ও অভ্যাস নিয়ে সঠিক Verb ব্যবহার করে ইংরেজিতে কথা বলা শেখা।',
    formulaOrRule: 'I / You / We / They + Base Verb | He / She / It + Verb(s/es)',
    ruleExplanationBn:
      'I, We, You, They-এর পর মূল Verb বসে (যেমন: I go), কিন্তু He, She বা একক নামের পর Verb-এর শেষে s বা es যুক্ত হয় (যেমন: She goes)।',
    keyVocabulary: [
      {
        word: 'arrive',
        meaningBn: 'পৌঁছানো',
        pronunciationBn: 'অ্যারাইভ',
        exampleEn: 'He arrives at the office at 9 AM.',
      },
      {
        word: 'prepare',
        meaningBn: 'প্রস্তুত করা',
        pronunciationBn: 'প্রিপেয়ার',
        exampleEn: 'We prepare daily reports before lunch.',
      },
    ],
    sampleSentences: [
      'I drink a cup of tea every morning.',
      'My colleague checks emails before starting work.',
    ],
    promptQuestionEn:
      'What time do you usually start your day, and what does one family member or colleague do every morning?',
  },
  {
    id: 'a1_sentence_formation_basics',
    level: 'A1',
    stepNumber: 3,
    category: 'sentence_formation',
    title: 'Building Clear Everyday Sentences',
    titleBn: 'SVO কাঠামোতে নির্ভুল ইংরেজি বাক্য গঠন',
    objectiveEn: 'Form natural positive and negative sentences without missing linking verbs.',
    objectiveBn: 'be-verb (am/is/are) এবং do/does সঠিকভাবে বসিয়ে বাংলা থেকে ইংরেজি বাক্য তৈরি।',
    formulaOrRule: 'Subject + am/is/are + Adjective/Noun  |  Subject + do/does not + Base Verb',
    ruleExplanationBn:
      'অবস্থা বোঝাতে (যেমন: "আমি ব্যস্ত") Subject-এর পর am/is/are অবশ্যই বসাতে হয় ("I am busy", শুধু "I busy" নয়)। কাজ না বোঝাতে do not / does not ব্যবহার করুন।',
    keyVocabulary: [
      {
        word: 'available',
        meaningBn: 'পাওয়া যায় এমন / ফ্রি থাকা',
        pronunciationBn: 'অ্যাভেইলেবল',
        exampleEn: 'I am available for a quick call.',
      },
      {
        word: 'focused',
        meaningBn: 'মনোযোগী',
        pronunciationBn: 'ফোকাস্ড',
        exampleEn: 'She is very focused on her goal.',
      },
    ],
    sampleSentences: [
      'I am ready for today’s task.',
      'I do not have any pending emails right now.',
    ],
    promptQuestionEn:
      'Please make one positive sentence with "I am" and one negative sentence using "I do not" about your day.',
  },
  {
    id: 'a2_grammar_past_simple',
    level: 'A2',
    stepNumber: 4,
    category: 'grammar',
    title: 'Past Simple: Talking About Yesterday',
    titleBn: 'অতীতের ঘটনা বলার সঠিক নিয়ম (Past Simple)',
    objectiveEn: 'Avoid mixing "am/was" with past verbs and speak naturally about completed events.',
    objectiveBn: '"I am go yesterday" ধরনের ভুল এড়িয়ে সঠিকভাবে অতীতের ঘটনা বর্ণনা করা।',
    formulaOrRule: 'Subject + Past Verb (V2)  |  Negative: Subject + did not + Base Verb (V1)',
    ruleExplanationBn:
      'গতকাল বা অতীতের কাজ বোঝাতে Verb-এর Past রূপ (V2, যেমন went, saw, finished) বসে—এর আগে am বা is বসে না। না-বোধক বাক্যে did not-এর পর মূল Verb (V1) বসে।',
    keyVocabulary: [
      {
        word: 'yesterday',
        meaningBn: 'গতকাল',
        pronunciationBn: 'ইয়েস্টারডে',
        exampleEn: 'I went to the market yesterday evening.',
      },
      {
        word: 'completed',
        meaningBn: 'সম্পন্ন করেছে',
        pronunciationBn: 'কমপ্লিটেড',
        exampleEn: 'We completed the shipment check on time.',
      },
    ],
    sampleSentences: [
      'I went to the office early yesterday.',
      'I did not stay late because I finished my work.',
    ],
    promptQuestionEn:
      'Tell me two things you did yesterday using past tense verbs like went, met, cooked, or finished.',
  },
  {
    id: 'a2_vocab_office_daily',
    level: 'A2',
    stepNumber: 5,
    category: 'vocabulary',
    title: 'Essential Workplace & Daily Vocabulary',
    titleBn: 'অফিস ও দৈনন্দিন জীবনের প্রয়োজনীয় শব্দভান্ডার',
    objectiveEn: 'Use precise action verbs and polite expressions in real conversations.',
    objectiveBn: 'একই সাধারণ শব্দের বদলে সঠিক ও প্রাসঙ্গিক ইংরেজি শব্দ ব্যবহার শেখা।',
    formulaOrRule: 'Polite Request: Could you please + Base Verb...? / I would like to + Base Verb...',
    ruleExplanationBn:
      'সরাসরি আদেশ দেওয়ার বদলে "Could you please..." অথবা "I would like to..." ব্যবহার করলে ইংরেজি অনেক ভদ্র ও স্বাভাবিক শোনায়।',
    keyVocabulary: [
      {
        word: 'confirm',
        meaningBn: 'নিশ্চিত করা',
        pronunciationBn: 'কনফার্ম',
        exampleEn: 'Could you please confirm the meeting time?',
      },
      {
        word: 'schedule',
        meaningBn: 'সময়সূচি / সময় নির্ধারণ করা',
        pronunciationBn: 'স্কেজুল',
        exampleEn: 'Let us schedule a short discussion tomorrow.',
      },
      {
        word: 'update',
        meaningBn: 'হালনাগাদ তথ্য জানানো',
        pronunciationBn: 'আপডেট',
        exampleEn: 'I will send you an update this afternoon.',
      },
    ],
    sampleSentences: [
      'Could you please confirm if the file is ready?',
      'I would like to share a quick update with you.',
    ],
    promptQuestionEn:
      'Using the word "confirm" or "update", ask me a polite question as if I am your teammate.',
  },
  {
    id: 'b1_grammar_prepositions_time_place',
    level: 'B1',
    stepNumber: 6,
    category: 'grammar',
    title: 'Mastering Prepositions: In, On, At',
    titleBn: 'সময় ও স্থানে In, On, At-এর নিখুঁত ব্যবহার',
    objectiveEn: 'Eliminate the most common preposition mistakes in spoken English.',
    objectiveBn: 'কথা বলার সময় In, On এবং At কোথায় বসবে তা সহজে মনে রাখার কৌশল।',
    formulaOrRule: 'AT = Exact time/point | ON = Days/Dates/Surfaces | IN = Months/Years/Inside Spaces',
    ruleExplanationBn:
      'নির্দিষ্ট ঘড়ির সময় বা ছোট স্থানে AT (at 10 AM, at the desk), বার বা তারিখে ON (on Monday, on May 5), এবং মাস, বছর বা বড় শহর/দেশে IN (in Dhaka, in June) বসে।',
    keyVocabulary: [
      {
        word: 'deadline',
        meaningBn: 'নির্ধারিত শেষ সময়',
        pronunciationBn: 'ডেডলাইন',
        exampleEn: 'The deadline is on Friday at 5 PM.',
      },
      {
        word: 'appointment',
        meaningBn: 'পূর্বনির্ধারিত সাক্ষাৎ',
        pronunciationBn: 'অ্যাপয়েন্টমেন্ট',
        exampleEn: 'I have an appointment in the afternoon.',
      },
    ],
    sampleSentences: [
      'Our weekly review starts at 10 AM on Monday.',
      'I joined the company in January.',
    ],
    promptQuestionEn:
      'Tell me about an upcoming plan or meeting using at least two prepositions: one for time (at/on) and one for month or place (in).',
  },
  {
    id: 'b1_sentence_connectors',
    level: 'B1',
    stepNumber: 7,
    category: 'sentence_formation',
    title: 'Connecting Ideas Fluently (Although, Because, Therefore)',
    titleBn: 'দীর্ঘ ও প্রাঞ্জল বাক্য গঠনে Linking Words',
    objectiveEn: 'Speak in connected multi-clause sentences instead of choppy short fragments.',
    objectiveBn: 'ছোট ছোট বাক্য আলাদা না বলে because, although, however ব্যবহার করে সাবলীলভাবে যুক্ত করা।',
    formulaOrRule: 'Statement + because + Reason  |  Although + Contrast Clause, Main Clause',
    ruleExplanationBn:
      'মনে রাখবেন: ইংরেজিতে একই বাক্যে "Although" এবং "but" একসাথে ব্যবহার করা যায় না। "Although it rained, I went out" সঠিক; "Although it rained, but..." ভুল।',
    keyVocabulary: [
      {
        word: 'although',
        meaningBn: 'যদিও',
        pronunciationBn: 'অলদো',
        exampleEn: 'Although the traffic was heavy, I arrived on time.',
      },
      {
        word: 'therefore',
        meaningBn: 'অতএব / সেই কারণে',
        pronunciationBn: 'দেয়ারফোর',
        exampleEn: 'The report had errors; therefore, we revised it.',
      },
    ],
    sampleSentences: [
      'I stayed focused because the project mattered to our client.',
      'Although the schedule was tight, we delivered everything smoothly.',
    ],
    promptQuestionEn:
      'Say a full sentence using "although" or "because" to describe a challenge you solved recently.',
  },
  {
    id: 'b2_professional_fluency_conditionals',
    level: 'B2',
    stepNumber: 8,
    category: 'sentence_formation',
    title: 'Professional Conditionals & Diplomatic Speaking',
    titleBn: 'উচ্চতর স্তরের Conditional ও মার্জিত মতামত প্রকাশ',
    objectiveEn: 'Express hypothetical plans, negotiations, and diplomatic disagreement clearly.',
    objectiveBn: 'মিটিং বা গুরুত্বপূর্ণ আলোচনায় If-clause এবং ভদ্র দ্বিমত প্রকাশের কৌশল।',
    formulaOrRule: '2nd Conditional: If + Past Simple, Subject + would/could + Base Verb',
    ruleExplanationBn:
      'ভবিষ্যতের কল্পনা বা মার্জিত প্রস্তাব দিতে "If we adjusted the timeline, we could finish faster" — এই কাঠামো ব্যবহার করলে কথা অনেক পরিণত শোনায়।',
    keyVocabulary: [
      {
        word: 'perspective',
        meaningBn: 'দৃষ্টিভঙ্গি',
        pronunciationBn: 'পারস্পেক্টিভ',
        exampleEn: 'From my perspective, early testing saves time.',
      },
      {
        word: 'prioritize',
        meaningBn: 'অগ্রাধিকার দেওয়া',
        pronunciationBn: 'প্রায়োরিটাইজ',
        exampleEn: 'If we prioritize urgent tasks, quality will improve.',
      },
    ],
    sampleSentences: [
      'If we prioritized client feedback earlier, we would avoid delays.',
      'I see your point; however, from my perspective we need more data.',
    ],
    promptQuestionEn:
      'In a professional setting, what would you improve if you had extra time or resources this week?',
  },
];

export function getLessonById(lessonId?: string): StructuredLessonBlueprint {
  if (!lessonId) return STRUCTURED_ENGLISH_CURRICULUM[0];
  return (
    STRUCTURED_ENGLISH_CURRICULUM.find((l) => l.id === lessonId) ||
    STRUCTURED_ENGLISH_CURRICULUM[0]
  );
}

export function selectNextCurriculumLesson(params: {
  evaluatedLevel: TeacherCefrLevel;
  completedLessonIds: string[];
  focusArea?: TeacherFocusArea;
  requestedLessonId?: string;
}): StructuredLessonBlueprint {
  if (params.requestedLessonId) {
    return getLessonById(params.requestedLessonId);
  }

  const completed = new Set(params.completedLessonIds || []);

  if (params.focusArea === 'diagnostic') {
    return STRUCTURED_ENGLISH_CURRICULUM[0];
  }

  if (params.focusArea && params.focusArea !== 'auto') {
    const categoryCandidates = STRUCTURED_ENGLISH_CURRICULUM.filter(
      (l) => l.category === params.focusArea,
    );
    const uncompletedInCat = categoryCandidates.find((l) => !completed.has(l.id));
    if (uncompletedInCat) return uncompletedInCat;
    if (categoryCandidates.length > 0) {
      return categoryCandidates[categoryCandidates.length - 1];
    }
  }

  // Prefer uncompleted lessons at or near student's evaluated CEFR level
  const levelOrder: TeacherCefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1'];
  const currentIdx = Math.max(0, levelOrder.indexOf(params.evaluatedLevel));

  const nextUncompleted = STRUCTURED_ENGLISH_CURRICULUM.find((l) => {
    if (completed.has(l.id)) return false;
    const lessonIdx = levelOrder.indexOf(l.level);
    return lessonIdx >= Math.max(0, currentIdx - 1);
  });

  if (nextUncompleted) return nextUncompleted;

  const anyUncompleted = STRUCTURED_ENGLISH_CURRICULUM.find((l) => !completed.has(l.id));
  return anyUncompleted || STRUCTURED_ENGLISH_CURRICULUM[STRUCTURED_ENGLISH_CURRICULUM.length - 1];
}

export function mapScoreToCefrLevel(score: number): TeacherCefrLevel {
  if (score >= 90) return 'C1';
  if (score >= 76) return 'B2';
  if (score >= 55) return 'B1';
  if (score >= 30) return 'A2';
  return 'A1';
}

export function createInitialTeacherProgressState(userId: string): TeacherProgressState {
  const firstLesson = STRUCTURED_ENGLISH_CURRICULUM[0];
  return {
    userId,
    evaluatedLevel: 'A1',
    levelScore: 20,
    levelEvaluated: false,
    currentLessonId: firstLesson.id,
    currentStepIndex: 1,
    completedLessonIds: [],
    weakAreas: [],
    masteredTopics: [],
    recentMistakes: [],
    memorySummary: 'New student starting AI English Teacher for the first time.',
    totalSpokenAnswers: 0,
    correctAnswersCount: 0,
    lessonsHistory: [],
    activeTurns: [],
    updatedAt: new Date().toISOString(),
  };
}
