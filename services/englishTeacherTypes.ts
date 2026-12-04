export type TeacherCefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1';

export type TeacherFocusArea =
  | 'auto'
  | 'diagnostic'
  | 'grammar'
  | 'vocabulary'
  | 'sentence_formation';

export interface TeacherVocabularyItem {
  word: string;
  meaningBn: string;
  pronunciationBn?: string;
  exampleEn: string;
}

export interface StructuredLessonBlueprint {
  id: string;
  level: TeacherCefrLevel;
  stepNumber: number;
  category: Exclude<TeacherFocusArea, 'auto'>;
  title: string;
  titleBn: string;
  objectiveEn: string;
  objectiveBn: string;
  formulaOrRule: string;
  ruleExplanationBn: string;
  keyVocabulary: TeacherVocabularyItem[];
  sampleSentences: string[];
  promptQuestionEn: string;
}

export interface TeacherMistakeItem {
  type:
    | 'grammar'
    | 'tense'
    | 'article'
    | 'preposition'
    | 'word_choice'
    | 'sentence_structure'
    | 'spelling';
  label: string;
  incorrectPart: string;
  correction: string;
}

export interface TeacherMistakeCorrection {
  hasMistake: boolean;
  userSaid: string;
  correctedSentence: string;
  ruleName: string;
  explanationBn: string;
  naturalTipEn?: string;
  mistakes: TeacherMistakeItem[];
}

export interface TeacherTurnRecord {
  id: string;
  role: 'teacher' | 'student';
  textEn: string;
  banglaExplanation?: string;
  audioScriptEn?: string;
  lessonCard?: StructuredLessonBlueprint;
  correction?: TeacherMistakeCorrection;
  isCorrectAnswer?: boolean;
  encouragementBn?: string;
  timestamp: string;
  createdAtMs: number;
}

export interface TeacherSessionSummary {
  id: string;
  lessonId: string;
  lessonTitle: string;
  level: TeacherCefrLevel;
  category: Exclude<TeacherFocusArea, 'auto'>;
  scorePct: number;
  turnsCount: number;
  mistakesFixedCount: number;
  summaryNote: string;
  completedAt: string;
}

export interface TeacherProgressState {
  userId: string;
  evaluatedLevel: TeacherCefrLevel;
  levelScore: number; // 0-100 continuous mastery
  levelEvaluated: boolean;
  currentLessonId: string;
  currentStepIndex: number;
  completedLessonIds: string[];
  weakAreas: string[];
  masteredTopics: string[];
  recentMistakes: string[];
  memorySummary: string;
  totalSpokenAnswers: number;
  correctAnswersCount: number;
  lessonsHistory: TeacherSessionSummary[];
  activeTurns: TeacherTurnRecord[];
  updatedAt: string;
}

export type TeacherActionType =
  | 'start_lesson'
  | 'submit_answer'
  | 'next_lesson'
  | 'repeat_or_clarify';

export interface TeacherStepRequest {
  action: TeacherActionType;
  userId: string;
  userName?: string;
  focusArea?: TeacherFocusArea;
  requestedLessonId?: string;
  studentAnswer?: string;
  progressState: TeacherProgressState;
  currentLesson?: StructuredLessonBlueprint;
  conversationHistory?: Array<{ role: 'teacher' | 'student'; textEn: string }>;
}

export interface TeacherStepResponseSuccess {
  ok: true;
  teacherMessageEn: string;
  spokenAudioScriptEn: string;
  banglaExplanation: string;
  questionForStudentEn: string;
  activeLesson: StructuredLessonBlueprint;
  mistakeCorrection?: TeacherMistakeCorrection;
  isAnswerCorrect?: boolean;
  lessonCompleted?: boolean;
  recommendedNextLessonId?: string;
  evaluatedLevel: TeacherCefrLevel;
  levelScore: number;
  levelEvaluated: boolean;
  updatedWeakAreas: string[];
  updatedMasteredTopics: string[];
  updatedMemorySummary: string;
  modelUsed: string;
}

export interface TeacherStepResponseError {
  ok: false;
  httpStatus: number;
  errorCode: string;
  error: string;
}

export type TeacherStepResponse = TeacherStepResponseSuccess | TeacherStepResponseError;
