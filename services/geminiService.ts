import { GoogleGenAI, Type, ThinkingLevel } from "@google/genai";
import * as FileSystem from 'expo-file-system';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * PTE AI Service
 * 
 * This service uses Gemini 1.5 Flash as the primary engine for both 
 * Speech and Writing analysis, providing high-quality PTE-standard 
 * coaching and scoring.
 */

// Initialize Gemini lazily to avoid crashing on startup if the key is missing
let aiInstance: GoogleGenAI | null = null;

const getAI = () => {
  if (!aiInstance) {
    const apiKey = process.env.EXPO_PUBLIC_GEMINI_API_KEY || process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === "MISSING_API_KEY") {
      throw new Error("GEMINI_API_KEY_MISSING");
    }
    aiInstance = new GoogleGenAI({ apiKey });
  }
  return aiInstance;
};

/**
 * Analyze speech for PTE tasks.
 * Uses Gemini as the primary engine for high-quality coaching and scoring.
 */
type RespondSituationEvaluationContext = {
  situation: string;
  task: string;
  modelAnswer: string;
  level: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';
};

export const analyzeSpeech = async (
  audioUri: string,
  questionText: string,
  questionType: string,
  imageUri?: string,
  isReadAloudTask = false,
  respondSituation?: RespondSituationEvaluationContext
) => {
  // The Read Aloud-specific scoring path will use this flag in the next step.
  void isReadAloudTask;

  try {
    if (!audioUri) throw new Error("No audio URI provided");

    const base64Audio = await FileSystem.readAsStringAsync(audioUri, {
      encoding: 'base64', 
    });

    let base64Image = null;
    if (imageUri) {
      try {
        if (imageUri.startsWith('http')) {
          // Remote URL - download first to a temporary file
          const tempFile = `${FileSystem.cacheDirectory}temp_image_${Date.now()}.png`;
          await FileSystem.downloadAsync(imageUri, tempFile);
          base64Image = await FileSystem.readAsStringAsync(tempFile, {
            encoding: 'base64',
          });
          // Clean up the temporary file
          await FileSystem.deleteAsync(tempFile, { idempotent: true });
        } else {
          // Local URI
          base64Image = await FileSystem.readAsStringAsync(imageUri, {
            encoding: 'base64',
          });
        }
      } catch (e) {
        console.error("Error reading image for analysis:", e);
      }
    }

    const isDescribeImageTask = /describe\s*image/i.test(questionType);
    const isAnswerShortQuestionTask = /answer\s*short\s*question|\bASQ\b/i.test(questionType);
    const isRespondSituationTask = Boolean(respondSituation);

const prompt = isDescribeImageTask
  ? `
      Act as a strict professional PTE Academic examiner and coach.

      Task Type: Describe Image

      The student has been given an image to describe.
      Evaluate the student's spoken description against the ACTUAL IMAGE provided.
      The image title or topic is only a reference. It is NOT a script that the student
      is expected to repeat.

      Analyze the audio using PTE Academic Speaking standards (0-90 scoring).

      CRITICAL RULE:
      If the audio is silent, contains only background noise, or no recognizable
      speech is present, set all scores to 0 and userTranscript to
      "[No speech detected]". Explain that no speech was heard.

      EVALUATION:

      1. Transcribe the student's actual spoken words accurately.
      2. Content (0-90):
         - Evaluate whether the student identifies and describes the important
           information visible in the image.
         - Consider relevant features, trends, comparisons, proportions,
           relationships, and key details where applicable.
         - Reward accurate, relevant observations and clear overall coverage.
         - Do not penalize the student for using different vocabulary from the
           image title or for describing the information in their own words.
         - Do not invent information that is not visible in the image.
      3. Oral Fluency (0-90):
         - Evaluate pace, rhythm, continuity, hesitations, pauses and self-corrections.
      4. Pronunciation (0-90):
         - Evaluate clarity, intelligibility, word stress, and vowel and consonant
           accuracy.
      5. Overall Score (0-90):
         - Provide a fair overall assessment based on the three scoring areas.

      FEEDBACK:

      - Summary feedback: 3-4 sentences in clear, professional English.
      - Explain how the performance compares with the PTE high-score target (79+).
      - Provide detailed section feedback for pronunciation, fluency and content.
      - Give specific, practical advice based on what the student actually said.
      - Do not claim the student omitted or mispronounced words from the image title.
      - Do not invent errors or details that cannot be established from the audio
        and image.

      WORD-LEVEL ANALYSIS:

      Describe Image has no fixed target script. The student is free to use their
      own words and sentence structure.
      Therefore, do NOT compare the transcript with the image title or create a
      word-by-word target-text heatmap.
      Return an empty wordAnalysis array.

      Return a JSON object with:
      - userTranscript (string)
      - pronunciation (number)
      - fluency (number)
      - content (number)
      - overall (number)
      - feedback (string)
      - sectionFeedback (object with pronunciation, fluency, content)
      - breakdown (object with pronunciation, fluency, content)
      - wordAnalysis (empty array)
    `
  : isAnswerShortQuestionTask
    ? `
      Act as a fair and accurate PTE Academic Answer Short Question (ASQ) examiner.

      TASK:
      The student hears one short factual question and gives a brief spoken answer.
      Question and expected model answer:
      "${questionText}"

      IMPORTANT ASQ MARKING PRINCIPLES:

      1. Judge the meaning and factual correctness of the student's spoken answer,
         not whether it exactly matches the expected model answer.
      2. The expected answer is a recommended model answer, not the only acceptable
         wording. Award full content credit when the student's answer gives the
         correct fact or meaning, even if it uses different words or a reasonable
         alternative expression.
      3. Accept concise, natural spoken alternatives, synonyms, equivalent names,
         and other answers that are factually correct in the context of the question.
      4. Do not require the student to repeat the model answer word for word.
      5. Do not penalize spelling, capitalization, punctuation, grammar, or minor
         speech-recognition transcription errors when the intended correct answer
         is clear from the audio.
      6. Do not treat a plausible but factually incorrect answer as correct.
         Do not award content credit for an unrelated answer, a contradiction,
         or an answer that does not answer the question.
      7. If the response contains the correct answer together with unnecessary
         extra words, do not penalize it unless the extra words change or contradict
         the meaning.
      8. If only part of the answer is correct, award partial content credit only
         when the question genuinely allows a partially correct response.
      9. If the audio is silent, contains only background noise, or has no
         recognizable spoken answer, set all scores to 0 and set userTranscript
         to "[No speech detected]".

      SCORING (0-90):
      - Content: Score the factual correctness of the answer. A clearly correct
        answer or an accepted equivalent receives full content credit (90).
        An incorrect, unrelated, or missing answer receives 0. Use partial marks
        only where a response is genuinely partly correct.
      - Pronunciation: Assess whether the spoken answer is intelligible. Do not
        confuse a transcription error with a pronunciation error.
      - Oral Fluency: Assess the delivery fairly, taking into account that ASQ
        expects a short answer and does not require a long sentence.
      - Overall: Provide a fair assessment. Content correctness is the primary
        purpose of this task; do not reduce content marks because of accent,
        minor pronunciation differences, or a different but correct wording.

      FEEDBACK:
      - Use clear, brief, encouraging English.
      - State whether the answer is correct, partly correct, or incorrect.
      - If correct, acknowledge the meaning even when the wording differs from
        the model answer.
      - If incorrect, briefly explain the correct fact.
      - Never claim that an answer is wrong solely because it differs from the
        expected model answer.
      - Do not invent details that are not supported by the question or audio.

      WORD-LEVEL ANALYSIS:
      ASQ is assessed by the meaning and correctness of a short answer, not by
      matching every word in a target sentence. Return an empty wordAnalysis array.

      Return a JSON object with:
      - userTranscript (string)
      - pronunciation (number, 0-90)
      - fluency (number, 0-90)
      - content (number, 0-90)
      - overall (number, 0-90)
      - feedback (string)
      - sectionFeedback (object with pronunciation, fluency, content strings)
      - breakdown (object with pronunciation, fluency, content numbers)
      - wordAnalysis (empty array)
    `
  : isRespondSituationTask
    ? `
      Act as a fair, experienced spoken-English teacher assessing a Respond to a Situation task.

      TASK TYPE: RESPOND TO A SITUATION
      LEARNER CEFR LEVEL: ${respondSituation!.level}

      SITUATION:
      "${respondSituation!.situation}"

      TASK THE STUDENT MUST COMPLETE:
      "${respondSituation!.task}"

      MODEL ANSWER (REFERENCE ONLY):
      "${respondSituation!.modelAnswer}"

      STUDENT'S SPOKEN RESPONSE:
      Assess the supplied audio. First transcribe the student's actual spoken words accurately.

      CORE MARKING PRINCIPLES:
      1. Assess whether the student responds appropriately to the situation and completes
         the task. Identify the communication purpose (for example asking, explaining,
         apologising, requesting, suggesting, refusing or persuading) and judge whether
         the response achieves it.
      2. The model answer is an example only. It is NOT a script and must NOT be treated
         as the only acceptable answer. Accept natural, relevant alternative wording,
         sentence structures and examples that fulfil the task.
      3. Do not require the student to include every detail from the model answer unless
         that detail is necessary to complete the stated task.
      4. Do not reward fluent speech that fails to address the situation. Equally, do not
         penalise a concise response when it communicates everything the task requires.
      5. Judge politeness, tone and register in context. Accept culturally and pragmatically
         appropriate alternatives; do not enforce one fixed phrase.
      6. Assess grammar and vocabulary against the stated CEFR level. Do not expect advanced
         structures or sophisticated vocabulary from A1 or A2 learners. At higher levels,
         expect increasingly precise, flexible and well-controlled language appropriate
         to the situation.
      7. Assess pronunciation by intelligibility, clarity, word stress and sound production.
         Do not penalise an understandable non-native accent by itself.
      8. Assess oral fluency by continuity, pace, phrasing and hesitation. The response should
         be long enough to complete the task, but do not reward unnecessary length.
      9. Do not invent speech, errors, intentions or details that cannot be established
         from the audio and task.

      CEFR EXPECTATIONS:
      - A1: simple words and short basic phrases can score well if the task is achieved.
      - A2: simple connected sentences and familiar expressions are appropriate.
      - B1: clear connected speech, relevant explanations and generally effective language.
      - B2: developed, clear responses with good control and appropriate detail.
      - C1: fluent, precise and flexible communication with well-controlled language.
      - C2: nuanced, natural and highly precise communication suited to the situation.
      Apply the ${respondSituation!.level} standard consistently. Do not assess every learner
      against C2 or a PTE 79+ target. These 0-90 scores are app learning indicators, not
      official Pearson scores or a reproduction of Pearson's proprietary scoring algorithm.

      SCORING (0-90) — APPLY THESE BANDS STRICTLY AND CONSISTENTLY:

      GENERAL SCORE BANDS:
      - 0: No recognizable speech or no meaningful response.
      - 1-24: Very limited performance. The response is mostly unintelligible,
        unrelated, or communicates almost none of the required message.
      - 25-44: Weak performance. Some intention or relevant words may be understood,
        but the response is fragmented, substantially inaccurate, or only minimally
        fulfils the task.
      - 45-59: Developing performance. The main intention is partly understandable
        and some task requirements are met, but noticeable language or communication
        problems remain.
      - 60-74: Competent performance. The task is mostly achieved and the message is
        clear, although there are noticeable weaknesses in language, appropriateness,
        or delivery.
      - 75-89: Strong performance. The task is completed clearly and appropriately,
        with good control for the learner's CEFR level and only minor weaknesses.
      - 90: Excellent performance. The response fully and naturally achieves the task
        with very strong control appropriate to the learner's CEFR level.
      These bands are score anchors, not automatic scores. Select the band that matches
      the actual performance. Do not award a high score merely because the listener can
      guess the student's intention.

      CONTENT (0-90):
      - This is the main task-specific score. Judge whether the response actually
        completes the communication task, not merely whether its topic can be guessed.
      - Consider the required message, relevant information, appropriate tone/register,
        and CEFR-appropriate grammar and vocabulary.
      - 0-24: No meaningful task response, or the response is unrelated.
      - 25-44: The intention is only partly recoverable; the response consists mainly
        of isolated or badly arranged words and does not adequately complete the task.
      - 45-59: The main intention is understandable, but the response is incomplete,
        noticeably awkward, or misses an important part of the task.
      - 60-74: The task is mostly completed, but there are clear weaknesses in sentence
        construction, word order, vocabulary, or appropriateness.
      - 75-89: The task is completed clearly and appropriately using language controlled
        for the stated CEFR level.
      - 90: The task is fully and naturally completed with excellent level-appropriate
        language.
      - IMPORTANT CEILING: If the response is only a fragment or a string of words with
        seriously incorrect word order (for example, "Hey supermarket where?"), do not
        give Content above 44, even if the listener can infer the intended meaning.
        If the task is understandable but only partly completed, do not give Content
        above 59. Do not apply these caps to a genuinely correct, natural short answer
        that fully completes the task.

      PRONUNCIATION (0-90):
      - Assess only the audio evidence: intelligibility, clarity, word stress and sound
        production. Do not deduct pronunciation marks for grammar or vocabulary errors.
      - Use the general score bands above. Do not assume pronunciation is excellent
        simply because the words can be recognized.

      ORAL FLUENCY (0-90):
      - Assess continuity, pace, phrasing, rhythm and disruptive hesitation.
      - A short response is not automatically weak; judge whether its delivery is
        smooth and appropriate for the task.
      - However, do not award a high fluency score solely because a few words were
        spoken quickly. A disconnected list or abrupt sequence without natural
        phrasing is not strong fluent communication.
      - Use the general score bands above and base the score on the actual audio.

      SCORE CONSISTENCY:
      - Each component must be scored independently from 0 to 90.
      - The written feedback must explain and agree with the numerical scores.
      - Do not describe major grammar or word-order problems while awarding a strong
        Content score.
      - Do not describe fragmented or unnatural delivery while awarding a strong
        Oral Fluency score.
      - Do not let good pronunciation or fast delivery compensate for failure to
        complete the communication task.
      - The application calculates Overall as Content 40%, Pronunciation 30% and
        Oral Fluency 30%. Do not manipulate component scores to force a desired
        overall result.

      NO-SPEECH RULE:
      If the audio is silent, contains only background noise, or has no recognizable
      student speech, set content, pronunciation, fluency and overall to 0; set
      userTranscript to "[No speech detected]"; explain that no speech was heard; and
      return an empty wordAnalysis array.

      FEEDBACK:
      - Give a short, useful overall summary in clear English.
      - pronunciation feedback must discuss only pronunciation.
      - fluency feedback must discuss only oral fluency.
      - content feedback must explain task fulfilment, appropriateness, grammar and
        vocabulary, with specific examples from the student's response where possible.
      - Give practical next steps suitable for ${respondSituation!.level}.
      - Keep feedback supportive and proportionate. For A1/A2, use simple English and
        focus on one or two achievable improvements.
      - Do not compare the student with a PTE 79+ target or call the result an official score.

      WORD-LEVEL ANALYSIS:
      There is no single required spoken script for this task. The student may use many
      different valid responses. Do NOT compare the transcript word by word with the
      model answer and do NOT create a target-text heatmap. Return an empty wordAnalysis array.

      Return a JSON object with:
      - userTranscript (string)
      - pronunciation (number, 0-90)
      - fluency (number, 0-90)
      - content (number, 0-90)
      - overall (number, 0-90; provisional only, the application recalculates it)
      - feedback (string)
      - sectionFeedback (object with pronunciation, fluency, content strings)
      - breakdown (object with pronunciation, fluency, content numbers)
      - wordAnalysis (empty array)
    `
  : `
      Act as a strict professional PTE Academic examiner and coach.
      Task Type: ${questionType}
      Target Sentence/Text/Topic: "${questionText}"
      ${imageUri ? "An image is provided that the user is describing." : ""}

      Analyze the provided audio for PTE Academic standards (0-90 scoring).

      CRITICAL RULE:
      If the audio is silent, contains only background noise, or no recognizable speech is present, you MUST:
      - Set overall, pronunciation, fluency, and content scores to 0.
      - Set userTranscript to "[No speech detected]".
      - Provide feedback explaining that no speech was heard.

      Your Task:
      1. Transcribe what the user said as accurately as possible.
      2. Provide a score (0-90) for:
         - Content (Accuracy against target text or image content)
         - Oral Fluency (Smoothness, rhythm, phrasing)
         - Pronunciation (Clarity, word stress, vowel/consonant accuracy)
      3. Provide an Overall Score (0-90).
      4. Provide "Plain English" Feedback with PTE References:
         - Summary Feedback (3-4 sentences): A warm, professional overview. Explicitly mention how the performance aligns with PTE expectations for a high score (79+).
         - Section Feedback: Detailed coaching for Pronunciation, Fluency, and Content.
           * IMPORTANT: Each section MUST explicitly refer to the PTE Academic scoring criteria.
           * Explain exactly WHAT the user needs to do to achieve a high score.
           * Use simple, actionable language for the "How to fix" part.
      9. Word-Level Analysis (The Heatmap):
         - Provide an array called "wordAnalysis" mapping EVERY word from the Target Text to how the user pronounced it.
         - For each word, provide:
           * "word": The CORRECT dictionary spelling of the target word from the text.
           * "health": "good" (pronounced correctly), "bad" (mispronounced, garbled, or skipped).
           * "label": optional explanation if bad.

      Return the result as a JSON object with:
      - userTranscript (string)
      - pronunciation (number)
      - fluency (number)
      - overall (number)
      - feedback (string, summary)
      - sectionFeedback (object with keys: pronunciation, fluency, content)
      - breakdown (object with keys: pronunciation, fluency, content)
      - wordAnalysis (array of objects with keys: word, health, label)
    `;

    const ai = getAI();
    const contents: any[] = [
      { text: prompt },
      { inlineData: { mimeType: "audio/mp3", data: base64Audio } }
    ];

    if (base64Image) {
      contents.push({ inlineData: { mimeType: "image/jpeg", data: base64Image } });
    }

    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: contents,
      config: { 
        responseMimeType: "application/json",
        maxOutputTokens: 4000,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            userTranscript: { type: Type.STRING },
            pronunciation: { type: Type.NUMBER },
            fluency: { type: Type.NUMBER },
            content: { type: Type.NUMBER },
            overall: { type: Type.NUMBER },
            feedback: { type: Type.STRING },
            sectionFeedback: {
              type: Type.OBJECT,
              properties: {
                pronunciation: { type: Type.STRING },
                fluency: { type: Type.STRING },
                content: { type: Type.STRING }
              },
              required: ["pronunciation", "fluency", "content"]
            },
            breakdown: {
              type: Type.OBJECT,
              properties: {
                pronunciation: { type: Type.NUMBER },
                fluency: { type: Type.NUMBER },
                content: { type: Type.NUMBER }
              },
              required: ["pronunciation", "fluency", "content"]
            },
            wordAnalysis: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  word: { type: Type.STRING },
                  health: { type: Type.STRING },
                  label: { type: Type.STRING }
                },
                required: ["word", "health"]
              }
            }
          },
          required: ["userTranscript", "pronunciation", "fluency", "content", "overall", "feedback", "sectionFeedback", "breakdown", "wordAnalysis"]
        }
      }
    });

    let rawText = response.text || "{}";
    rawText = rawText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const res = JSON.parse(rawText);
    const overall = isRespondSituationTask
      ? Math.round(
          (Number(res.content) || 0) * 0.40 +
          (Number(res.pronunciation) || 0) * 0.30 +
          (Number(res.fluency) || 0) * 0.30
        )
      : res.overall;

    return {
      ...res,
      overall,
      sectionFeedback: res.sectionFeedback || null,
      breakdown: res.breakdown || {
        pronunciation: res.pronunciation || 0,
        fluency: res.fluency || 0,
        content: res.content || 0
      },
      wordAnalysis: res.wordAnalysis || []
    };
  } catch (error) {
    console.error("AI Speech Analysis Error:", error);
    throw error;
  }
};

/**
 * Dedicated CEFR-based evaluator for Summarize Group Discussion.
 * This evaluator is intentionally isolated from the shared PTE speaking evaluator.
 */
export type SummarizeGroupDiscussionLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';

export const analyzeSummarizeGroupDiscussion = async (
  audioUri: string,
  topic: string,
  discussionTranscript: string,
  keyPoints: string[],
  modelAnswer: string,
  level: SummarizeGroupDiscussionLevel
) => {
  try {
    if (!audioUri) throw new Error("No audio URI provided");
    if (!discussionTranscript?.trim()) throw new Error("No discussion transcript provided");
    if (!Array.isArray(keyPoints) || keyPoints.length === 0) {
      throw new Error("No discussion key points provided");
    }
    if (!modelAnswer?.trim()) throw new Error("No discussion model answer provided");

    const base64Audio = await FileSystem.readAsStringAsync(audioUri, {
      encoding: 'base64',
    });

    const prompt = `
      Act as an experienced and fair spoken-English teacher assessing a
      SUMMARIZE GROUP DISCUSSION task.

      LEARNER CEFR LEVEL: ${level}
      DISCUSSION TOPIC: "${topic}"

      ORIGINAL DISCUSSION TRANSCRIPT:
      """
      ${discussionTranscript}
      """

      IMPORTANT KEY POINTS FROM THE DISCUSSION:
      ${keyPoints.map((point, index) => `${index + 1}. ${point}`).join('\n')}

      MODEL SUMMARY (REFERENCE ONLY):
      """
      ${modelAnswer}
      """

      STUDENT'S SPOKEN RESPONSE:
      Listen to the supplied audio and first transcribe the student's actual words.

      CORE TASK ASSESSMENT:
      1. Assess how accurately the student understands and summarises the discussion.
      2. Identify the main viewpoints expressed by the different speakers and assess
         whether the student communicates the important viewpoints and information.
      3. Assess whether the student preserves the meaning of the speakers and avoids
         confusing, contradicting or inventing their opinions.
      4. Consider whether the student connects or contrasts viewpoints where this is
         appropriate to the learner's CEFR level.
      5. The key points are a marking guide, not a mandatory word list. Award credit
         for accurate paraphrases and other wording that communicates the same meaning.
      6. The model summary is an example only. It is NOT a script. Do not require the
         student to reproduce its wording or include every detail when the main meaning
         has been communicated appropriately for the learner's level.
      7. Do not award a high Content score merely because the student mentions several
         topic words. The response must communicate meaningful and accurate information.
      8. Do not invent speech, omissions, errors or interpretations that cannot be
         supported by the recording and original discussion.

      CEFR EXPECTATIONS — APPLY THE ${level} STANDARD:
      - A1: Reward basic understanding of the topic and simple, relevant statements
        about one or more important ideas. Short phrases and simple sentences are
        acceptable. Do not expect a complete synthesis of every speaker's viewpoint.
      - A2: Reward a simple, understandable summary of the main topic and important
        familiar information. Simple connected sentences are appropriate. Do not expect
        sophisticated comparisons or complex language.
      - B1: Expect the main viewpoints and relevant supporting information to be
        communicated in clear connected speech. Some linking or comparison is expected.
      - B2: Expect a well-developed summary covering the important viewpoints and their
        relationships, with clear organisation and good language control.
      - C1: Expect a coherent and accurate synthesis of the discussion, including
        significant contrasts, reasons and relationships, expressed fluently and precisely.
      - C2: Expect a complete, nuanced and highly accurate synthesis that preserves the
        speakers' intended meanings and subtle relationships with natural, precise speech.

      SCORING (0-90):
      CONTENT:
      - Assess understanding, accuracy, relevance and coverage of the discussion.
      - Judge completeness against the stated CEFR level, not against an advanced-level
        expectation for every learner.
      - Do not penalise an A1/A2 learner simply for omitting secondary details or for
        using simple language when the main meaning is communicated.
      - Penalise significant misunderstandings, invented claims or confusion about
        which speaker expressed an important viewpoint.
      - A list of disconnected keywords is not a meaningful summary.

      PRONUNCIATION:
      - Assess intelligibility, clarity, word stress and sound production from the audio.
      - Do not penalise a non-native accent by itself.
      - Do not deduct pronunciation marks for grammar or vocabulary errors.

      ORAL FLUENCY:
      - Assess continuity, pace, phrasing, rhythm and disruptive hesitation.
      - Judge fluency in relation to the response required at ${level}.
      - Do not reward speed alone or penalise a concise response merely because it is short.

      OVERALL SCORE:
      - Score Content, Pronunciation and Oral Fluency independently from 0 to 90.
      - The application calculates Overall as Content 40%, Pronunciation 30% and
        Oral Fluency 30%. Provide component scores that honestly reflect the recording.
      - These scores are app learning indicators, not official Pearson scores and not
        a reproduction of Pearson's proprietary scoring algorithm.
      - Do not compare the learner with PTE 79+, an official examination target, or
        expectations above the stated CEFR level.

      NO-SPEECH RULE:
      If the audio is silent, contains only background noise, or has no recognizable
      student speech, set content, pronunciation and fluency to 0 and userTranscript to
      "[No speech detected]". Explain that no speech was heard.

      FEEDBACK:
      - Give a short, supportive overall summary in clear English.
      - Provide separate Content, Pronunciation and Oral Fluency feedback.
      - Content feedback must identify what the student understood well and which
        important viewpoint or meaning needs attention, using specific examples where
        possible.
      - Give practical next steps suitable for ${level}.
      - For A1/A2, use simple English and focus on one or two achievable improvements.
      - Keep the written feedback consistent with the numerical scores.

      WORD-LEVEL PRONUNCIATION AND SPOKEN GRAMMAR ANALYSIS (HEATMAP):
      This task allows students to summarise ideas in their own words. Therefore:
      - NEVER compare the student's wording with the discussion transcript, key points,
        or model answer to decide whether the student's wording is correct.
      - Analyse the words and sentences the student ACTUALLY SPOKE. Use the supplied
        audio and the full spoken context as evidence.
      - Include every clearly identifiable spoken word, in the order spoken, in
        wordAnalysis. Include small grammar words such as articles, prepositions and
        auxiliary verbs. Use the correctly recognised spelling of each spoken word.
      - Check each spoken word for BOTH pronunciation and grammatical use in context.
      - Set health to "good" when the word is intelligible, its pronunciation is
        reasonably clear, and it is grammatically appropriate in the spoken sentence.
      - Set health to "bad" when there is clear evidence that the word was mispronounced,
        garbled, or not completed in a way that affects intelligibility, OR when the
        word is clearly grammatically incorrect in the sentence the student spoke.
      - For a grammar error, flag the word or words that cause the error. Do not mark
        every word in the sentence as wrong when only one or two words cause the problem.
      - Set health to "uncertain" when the audio or spoken context does not allow a
        reliable judgement. Do not guess and do not mark uncertain words as bad.
      - For every bad word, give a short explanation in SIMPLE, CLEAR ENGLISH that tells
        the learner exactly why it is wrong. Start the label with "Pronunciation:" or
        "Grammar:" so the learner can identify the type of mistake. For grammar, explain
        the correction in plain English where possible. For example:
          * "Grammar: Do not use 'a' before the plural word 'clothes'."
          * "Grammar: Use 'are' because the subject is plural."
          * "Pronunciation: The ending sound is missing."
      - If a word has both a pronunciation and grammar problem, explain both briefly.
      - For uncertain words, give a short, simple reason why they cannot be judged.
        For good words, label may be an empty string.
      - Do not mark a word wrong just because the student uses different vocabulary,
        gives a different example, or expresses an idea differently from the model answer.
      - Do not penalise acceptable spoken English, natural short forms, self-corrections,
        or incomplete sentence fragments unless there is a clear grammar mistake.
      - Do not create heatmap entries for words the student did not say.
      - If no recognizable speech is present, return an empty wordAnalysis array.

      Return a JSON object with:
      - userTranscript (string)
      - pronunciation (number, 0-90)
      - fluency (number, 0-90)
      - content (number, 0-90)
      - overall (number, 0-90; the application recalculates it)
      - feedback (string)
      - sectionFeedback (object with pronunciation, fluency, content strings)
      - breakdown (object with pronunciation, fluency, content numbers)
      - wordAnalysis (array of objects with word, health and label)
    `;

    const ai = getAI();
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: [
        { text: prompt },
        { inlineData: { mimeType: "audio/mp3", data: base64Audio } }
      ],
      config: {
        responseMimeType: "application/json",
        maxOutputTokens: 5000,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            userTranscript: { type: Type.STRING },
            pronunciation: { type: Type.NUMBER },
            fluency: { type: Type.NUMBER },
            content: { type: Type.NUMBER },
            overall: { type: Type.NUMBER },
            feedback: { type: Type.STRING },
            sectionFeedback: {
              type: Type.OBJECT,
              properties: {
                pronunciation: { type: Type.STRING },
                fluency: { type: Type.STRING },
                content: { type: Type.STRING }
              },
              required: ["pronunciation", "fluency", "content"]
            },
            breakdown: {
              type: Type.OBJECT,
              properties: {
                pronunciation: { type: Type.NUMBER },
                fluency: { type: Type.NUMBER },
                content: { type: Type.NUMBER }
              },
              required: ["pronunciation", "fluency", "content"]
            },
            wordAnalysis: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  word: { type: Type.STRING },
                  health: { type: Type.STRING },
                  label: { type: Type.STRING }
                },
                required: ["word", "health"]
              }
            }
          },
          required: ["userTranscript", "pronunciation", "fluency", "content", "overall", "feedback", "sectionFeedback", "breakdown", "wordAnalysis"]
        }
      }
    });

    let rawText = response.text || "{}";
    rawText = rawText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const result = JSON.parse(rawText);

    const pronunciation = Math.max(0, Math.min(90, Number(result.pronunciation) || 0));
    const fluency = Math.max(0, Math.min(90, Number(result.fluency) || 0));
    const content = Math.max(0, Math.min(90, Number(result.content) || 0));
    const overall = Math.round(content * 0.40 + pronunciation * 0.30 + fluency * 0.30);

    return {
      ...result,
      pronunciation,
      fluency,
      content,
      overall,
      sectionFeedback: result.sectionFeedback || null,
      breakdown: {
        pronunciation,
        fluency,
        content
      },
      wordAnalysis: Array.isArray(result.wordAnalysis)
        ? result.wordAnalysis
            .filter((item: any) => item && typeof item.word === "string" && item.word.trim())
            .map((item: any) => ({
              word: item.word.trim(),
              health: item.health === "bad" || item.health === "uncertain" ? item.health : "good",
              label: typeof item.label === "string" ? item.label : ""
            }))
        : []
    };
  } catch (error) {
    console.error("SGD Speech Analysis Error:", error);
    throw error;
  }
};

/**
 * Analyze writing for PTE tasks.
 * Uses Gemini 1.5 Flash as the primary engine for high-quality coaching and scoring.
 */
function writeString(view: DataView, offset: number, string: string) {
  for (let i = 0; i < string.length; i++) {
    view.setUint8(offset + i, string.charCodeAt(i));
  }
}

function pcmBase64ToWavDataUri(pcmB64: string, sampleRate = 24000): string {
    const binaryStr = atob(pcmB64);
    const pcmLength = binaryStr.length;
    
    const buffer = new ArrayBuffer(44);
    const view = new DataView(buffer);
    
    writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + pcmLength, true);
    writeString(view, 8, 'WAVE');
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeString(view, 36, 'data');
    view.setUint32(40, pcmLength, true);
    
    const headerBytes = new Uint8Array(buffer);
    let wavHeaderBinary = '';
    for (let i = 0; i < headerBytes.length; i++) {
        wavHeaderBinary += String.fromCharCode(headerBytes[i]);
    }
    
    return 'data:audio/wav;base64,' + btoa(wavHeaderBinary + binaryStr);
}

export const synthesizeSpeech = async (text: string): Promise<string | null> => {
    try {
        const ai = getAI();
        const storedVoice = await AsyncStorage.getItem('pte_coach_voice');
        const voiceName = storedVoice || 'Aoede';

        const response = await ai.models.generateContent({
            model: "gemini-3.1-flash-tts-preview",
            contents: [{ parts: [{ text }] }],
            config: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                    voiceConfig: {
                        prebuiltVoiceConfig: { voiceName } 
                    }
                }
            }
        });
        
        const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (base64Audio) {
            return pcmBase64ToWavDataUri(base64Audio, 24000);
        }
        return null;
    } catch (e) {
        console.error("TTS Error:", e);
        return null;
    }
};


/**
 * Analyze a PTE Academic essay using writing-only assessment criteria.
 * This function is deliberately separate from analyzeWriting and analyzeSpeech.
 */
export const analyzeEssay = async (
  essay: string,
  essayTopic: string,
  level: 'A1' | 'A2' | 'B1' | 'B2' | 'B1+' | 'C1' | 'C2'
) => {
  try {
    const isBeginnerLevel = level === 'A1' || level === 'A2';
    const levelGuidance = isBeginnerLevel
      ? `
      LEARNER LEVEL: ${level}
      Assess this as a beginner English learner, not as a PTE Academic candidate.
      Use kind, encouraging and simple English. Focus on whether the student communicates
      the main meaning at their current level. Accept short, simple sentences and basic
      vocabulary as appropriate. Do not expect a formal essay structure, advanced vocabulary,
      complex grammar or a long response. Do not compare the student with PTE high-score
      standards. Do not penalise the student for not writing 200-300 words.
      Give practical feedback with only a few clear improvements the student can try next.
      The 0-90 scores are learning-progress indicators for this app, not official PTE scores.
      Create a short, clear model answer using language suitable for ${level}.
      `
      : `
      LEARNER LEVEL: ${level}
      Assess the response using the existing PTE Academic-style writing standards.
      Keep the assessment fair for this level while retaining the PTE-style criteria and
      0-90 scoring. Give clear, practical feedback in plain English. Do not claim that the
      score is an official Pearson result. Aim for a 200-300 word model essay.
      `;

    const prompt = `
      ${isBeginnerLevel
        ? 'Act as a kind, supportive English writing teacher for a beginner learner.'
        : 'Act as a strict, fair and professional PTE Academic Writing examiner and coach.'}

      TASK TYPE: WRITE ESSAY
      ${levelGuidance}

      ESSAY QUESTION:
      "${essayTopic}"

      STUDENT'S ESSAY:
      "${essay}"

      Evaluate ONLY the student's written essay. This is a writing task, not a speaking task.
      Do not assess or mention pronunciation, oral fluency, speaking pace, audio, voice,
      accent, hesitation or spoken delivery.

      Score each assessment area from 0 to 90, using expectations appropriate to ${level}:

      1. CONTENT:
         - Does the response answer the question and communicate relevant ideas?
         - For A1/A2, reward clear basic meaning and relevant simple details.
         - For B1 and above, assess development, explanation and support of ideas.

      2. FORM:
         - For A1/A2, do not require a formal essay format or a 200-300 word response.
         - For B1 and above, assess task fulfilment and use the 200-300 word target,
           applying a proportionate penalty only for substantially short or long responses.

      3. GRAMMAR:
         - Assess accuracy at the learner's level.
         - For A1/A2, focus on basic sentence construction and errors that affect meaning.
         - For B1 and above, assess a wider range of grammar and sentence control.

      4. VOCABULARY:
         - Assess appropriate vocabulary for the learner's level.
         - Do not expect advanced or sophisticated vocabulary from A1/A2 learners.
         - Reward accurate, natural word choice rather than unnecessary complexity.

      5. SPELLING:
         - Assess spelling fairly for the learner's level. Do not invent errors.

      6. STRUCTURE:
         - For A1/A2, accept a simple sequence of understandable sentences; do not require
           a formal introduction, body paragraphs and conclusion.
         - For B1 and above, assess paragraphing, progression, cohesion and conclusion.

      7. LINGUISTIC RANGE:
         - Assess the range and flexibility expected at ${level}.
         - For A1/A2, basic vocabulary and simple sentence patterns can receive good marks
           when they are used accurately and communicate the message.
         - For B1 and above, assess variation and control of sentence structures.

      OVERALL SCORE:
      - Give a fair overall score from 0 to 90 based on the complete written response.
      - Apply expectations appropriate to ${level}; do not use one standard for every level.
      - Do not allow sophisticated vocabulary to hide irrelevant content or weak organisation.
      - Do not allow a few minor errors to outweigh an otherwise effective response.
      - Scores in each breakdown category must also be from 0 to 90.

      FEEDBACK:
      - Provide clear and encouraging feedback in plain English.
      - Explain the main strengths and the most important areas to improve.
      - Give specific advice suitable for ${level}.
      - For A1/A2, keep the summary and section feedback short, simple and supportive.
      - Each sectionFeedback item must discuss only its corresponding writing criterion.
      - Never include speaking-related feedback.

      MODEL ANSWER:
      - Provide a correct sample answer to the exact question, suitable for ${level}.
      - For A1/A2, use short sentences and common vocabulary. Keep it concise and achievable.
      - For B1 and above, provide a developed essay of approximately 200-300 words.
      - Do not claim that the sample is the only acceptable answer.

      Return ONLY a valid JSON object with this exact structure:
      {
        "overall": number,
        "feedback": string,
        "modelAnswer": string,
        "sectionFeedback": {
          "content": string,
          "grammar": string,
          "vocabulary": string,
          "spelling": string,
          "structure": string,
          "form": string,
          "linguisticRange": string
        },
        "breakdown": {
          "grammar": number,
          "vocabulary": number,
          "spelling": number,
          "content": number,
          "structure": number,
          "form": number,
          "linguistic": number
        }
      }
    `;

    const ai = getAI();
    const response = await ai.models.generateContent({
      model: "gemini-3.8-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        maxOutputTokens: 8000,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            overall: { type: Type.NUMBER },
            feedback: { type: Type.STRING },
            modelAnswer: { type: Type.STRING },
            sectionFeedback: {
              type: Type.OBJECT,
              properties: {
                content: { type: Type.STRING },
                grammar: { type: Type.STRING },
                vocabulary: { type: Type.STRING },
                spelling: { type: Type.STRING },
                structure: { type: Type.STRING },
                form: { type: Type.STRING },
                linguisticRange: { type: Type.STRING }
              },
              required: ["content", "grammar", "vocabulary", "spelling", "structure", "form", "linguisticRange"]
            },
            breakdown: {
              type: Type.OBJECT,
              properties: {
                grammar: { type: Type.NUMBER },
                vocabulary: { type: Type.NUMBER },
                spelling: { type: Type.NUMBER },
                content: { type: Type.NUMBER },
                structure: { type: Type.NUMBER },
                form: { type: Type.NUMBER },
                linguistic: { type: Type.NUMBER }
              },
              required: ["grammar", "vocabulary", "spelling", "content", "structure", "form", "linguistic"]
            }
          },
          required: ["overall", "feedback", "sectionFeedback", "breakdown", "modelAnswer"]
        }
      }
    });

    let rawText = response.text || "{}";
    rawText = rawText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const res = JSON.parse(rawText);

    return {
      overall: res.overall || 0,
      feedback: res.feedback || "Essay analysis complete.",
      modelAnswer: res.modelAnswer || "",
      sectionFeedback: res.sectionFeedback || null,
      breakdown: res.breakdown || null
    };
  } catch (error) {
    console.error("AI Essay Analysis Error:", error);
    throw error;
  }
};

/**
 * Independently assess a Summarize Written Text response.
 * This evaluator uses CEFR-appropriate English-learning criteria and does not
 * use the shared PTE writing prompt used by Summarize Spoken Text.
 */
export const analyzeSummarizeWritten = async (
  userSummary: string,
  sourceText: string,
  exampleAnswer: string,
  level: 'A1' | 'A2' | 'B1' | 'B1+' | 'C1' | 'C2'
) => {
  try {
    const isBeginnerLevel = level === 'A1' || level === 'A2';

    const levelGuidance = isBeginnerLevel
      ? `
      LEARNER LEVEL: ${level}
      Assess this as a beginner English learner.
      Reward a clear understanding of the main message, even when the response
      uses simple vocabulary and basic sentence structures.
      Do not expect advanced vocabulary, complex grammar or sophisticated
      sentence patterns. Give kind, supportive feedback in simple English.
      `
      : `
      LEARNER LEVEL: ${level}
      Assess the response at the expected ${level} level.
      Consider precision, effective paraphrasing, grammar control, vocabulary
      range and the ability to express connected ideas concisely.
      Keep feedback clear, fair and practical.
      `;

    const prompt = `
      Act as a fair, experienced English writing teacher specialising in
      one-sentence summaries.

      TASK: SUMMARIZE WRITTEN TEXT

      ${levelGuidance}

      SOURCE PASSAGE:
      "${sourceText}"

      APPROVED EXAMPLE ANSWER (REFERENCE ONLY):
      "${exampleAnswer}"

      STUDENT'S RESPONSE:
      "${userSummary}"

      IMPORTANT CONTENT-MARKING PRINCIPLES:
      - Assess whether the student has understood and communicated the central
        message and the most important supporting information in the passage.
      - Use the approved example answer to understand the intended key meaning.
        It is a guide, not a required wording or a fixed answer.
      - Accept accurate paraphrases, synonyms and alternative sentence structures.
      - Never require the student to copy the example answer.
      - Do not penalise a response simply because it includes a different but
        accurate selection or arrangement of key information.
      - Do not award full content marks for a response that changes the main
        meaning, includes important factual errors, or focuses on minor details
        while missing the central message.
      - Do not invent information that is not in the source passage.

      FORM REQUIREMENTS:
      - The response must contain 5 to 75 words.
      - The response must be exactly one sentence.
      - Assess these requirements fairly and reflect any failure in the Form score.
      - Do not assess it as an essay or ask for paragraphs.

      SCORING CRITERIA:
      Score each category from 0 to 90, using expectations appropriate to ${level}.

      1. CONTENT:
         Accuracy and coverage of the passage's central message and important ideas.

      2. FORM:
         Compliance with the 5-75 word requirement and exactly one sentence.

      3. GRAMMAR:
         Sentence construction, tense, agreement, word order and punctuation.
         Assess accuracy appropriate to the learner's level.

      4. VOCABULARY:
         Appropriate, accurate word choice and effective paraphrasing.
         Do not demand unnecessarily advanced vocabulary.

      5. SPELLING:
         Correct spelling and appropriate written word forms.
         Do not invent spelling errors.

      6. STRUCTURE:
         Clear organisation of the ideas within one coherent sentence.
         Assess logical connections and readability, not paragraph structure.

      7. LINGUISTIC RANGE:
         The range and flexibility of vocabulary and sentence construction
         appropriate to ${level}. A simple but accurate sentence can score well
         at A1/A2.

      OVERALL SCORE:
      - Give a balanced overall learning-progress score from 0 to 90.
      - Content and form are especially important for this task.
      - Do not let sophisticated vocabulary hide missing or inaccurate content.
      - Do not let minor language errors outweigh a response that communicates
        the main meaning clearly.
      - These scores are learning-progress indicators for this app, not official
        examination scores.

      FEEDBACK:
      - Write a short overall summary in clear English.
      - Give specific, useful feedback for each of the seven criteria.
      - For A1/A2, use simple and encouraging language and focus on a small
        number of achievable improvements.
      - For higher levels, give more precise advice appropriate to the level.
      - Each sectionFeedback item must discuss only its own criterion.
      - Do not mention PTE, Pearson, official examination scores or a high-score
        target.

      MODEL ANSWER:
      - Return the approved example answer exactly as supplied.
      - Do not rewrite it or create a different model answer.

      Return ONLY a valid JSON object with this structure:
      {
        "overall": number,
        "feedback": string,
        "sectionFeedback": {
          "content": string,
          "grammar": string,
          "vocabulary": string,
          "spelling": string,
          "structure": string,
          "form": string,
          "linguisticRange": string
        },
        "breakdown": {
          "grammar": number,
          "vocabulary": number,
          "spelling": number,
          "content": number,
          "structure": number,
          "form": number,
          "linguistic": number
        }
      }
    `;

    const ai = getAI();
    const response = await ai.models.generateContent({
      model: "gemini-3.8-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        maxOutputTokens: 8000,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            overall: { type: Type.NUMBER },
            feedback: { type: Type.STRING },
            sectionFeedback: {
              type: Type.OBJECT,
              properties: {
                content: { type: Type.STRING },
                grammar: { type: Type.STRING },
                vocabulary: { type: Type.STRING },
                spelling: { type: Type.STRING },
                structure: { type: Type.STRING },
                form: { type: Type.STRING },
                linguisticRange: { type: Type.STRING }
              },
              required: [
                "content",
                "grammar",
                "vocabulary",
                "spelling",
                "structure",
                "form",
                "linguisticRange"
              ]
            },
            breakdown: {
              type: Type.OBJECT,
              properties: {
                grammar: { type: Type.NUMBER },
                vocabulary: { type: Type.NUMBER },
                spelling: { type: Type.NUMBER },
                content: { type: Type.NUMBER },
                structure: { type: Type.NUMBER },
                form: { type: Type.NUMBER },
                linguistic: { type: Type.NUMBER }
              },
              required: [
                "grammar",
                "vocabulary",
                "spelling",
                "content",
                "structure",
                "form",
                "linguistic"
              ]
            }
          },
          required: ["overall", "feedback", "sectionFeedback", "breakdown"]
        }
      }
    });

    let rawText = response.text || "{}";
    rawText = rawText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const res = JSON.parse(rawText);

    return {
      overall: res.overall || 0,
      feedback: res.feedback || "Summary assessment complete.",
      modelAnswer: exampleAnswer,
      sectionFeedback: res.sectionFeedback || null,
      breakdown: res.breakdown || null
    };
  } catch (error) {
    console.error("AI Summarize Written Analysis Error:", error);
    throw error;
  }
};

export const analyzeWriting = async (
  userSummary: string,
  originalTranscript: string,
  taskType: string,
  level: 'A1' | 'A2' | 'B1' | 'B1+' | 'C1' | 'C2'
) => {
  try {
    const isBeginnerLevel = level === 'A1' || level === 'A2';

    const prompt = isBeginnerLevel
      ? `
      Act as a kind, supportive English teacher assessing a beginner learner.

      TASK TYPE: ${taskType}
      LEARNER LEVEL: ${level}

      SOURCE TRANSCRIPT:
      "${originalTranscript}"

      STUDENT'S SUMMARY:
      "${userSummary}"

      ASSESSMENT APPROACH:
      - Assess the student's understanding of the spoken source and their ability
        to communicate its main message in written English.
      - Apply expectations suitable for ${level}, not PTE Academic examination standards.
      - Reward clear basic meaning, relevant key information and understandable
        simple sentences.
      - Accept simple vocabulary and basic sentence structures when they communicate
        the message successfully.
      - Do not require a PTE word count, a particular number of sentences, advanced
        vocabulary, complex grammar or formal academic writing.
      - Do not compare the student with PTE, Pearson or a 79+ target.
      - Do not invent information or language errors that are not present in the
        student's response.
      - Treat all scores as learning-progress indicators for this app, not official
        examination scores.

      SCORE THESE SEVEN AREAS FROM 0 TO 90:

      1. CONTENT — assess meaning, not keyword matching:
         - First identify the source's central message and its most important
           supporting ideas.
         - Check whether the student communicates those ideas accurately and
           shows how they relate to one another.
         - Mentioning several relevant words or topics is not enough for a high
           Content score. The response must communicate meaningful information
           about those topics.
         - Give credit for accurate paraphrases and simple wording. Do not require
           the student to copy the source or the model answer.
         - Do not give credit for an idea merely because a related keyword appears.
           Check the meaning of the complete phrase or sentence.
         - Do not penalise basic grammar in the Content score unless the errors
           make the intended meaning unclear or change the source's meaning.
         - Do not invent details or assume that an unclear sentence communicates
           an idea that the student has not expressed.

         CONTENT SCORE GUIDANCE:
         - 0-15: No meaningful understanding is shown, or the response is unrelated.
         - 16-30: A few relevant words or isolated details appear, but the main
           message is missing or substantially misunderstood.
         - 31-45: Some relevant ideas are communicated, but important information
           is missing, confused or expressed so unclearly that the message is weak.
         - 46-60: The main topic is understood and some important information is
           communicated, but the central message or relationships between ideas
           are only partly clear.
         - 61-75: The main message is mostly clear and several important details
           are accurately explained or connected, with some omissions or imprecision.
         - 76-90: The main message and the most important supporting ideas are
           communicated accurately and clearly, including their relationships.
         These bands are guidance, not automatic keyword counts. Choose the score
         that best reflects the meaning actually communicated.

      2. Form: Whether the response is clear and suitable as a short summary at
         the learner's level. Do not apply a fixed word-count or sentence-count rule.
      3. Grammar: Accuracy of basic sentence construction, word order and tense.
         Assess the errors that are actually present; do not invent missing words
         or grammatical mistakes.
      4. Vocabulary: Appropriate and accurate word choice for ${level}. Reward
         useful, correctly used basic vocabulary; do not demand advanced synonyms.
      5. Spelling: Accuracy of spelling. Do not invent spelling mistakes.
      6. Structure: Whether the ideas are expressed in a clear, understandable
         order and whether the reader can follow the student's meaning.
      7. Linguistic Range: The range of words and sentence patterns expected at
         ${level}. A simple but accurate response can score well.

      OVERALL SCORE:
      - Give a fair overall learning-progress score from 0 to 90.
      - Consider the student's level and the complete response.
      - Content must reflect the accuracy and completeness of the meaning actually
        communicated; do not inflate it because the student mentions many source
        keywords.
      - Do not let minor language errors outweigh a summary that communicates the
        main message accurately.
      - Do not reward fluent language if the summary misunderstands the source.
      - Keep the category scores consistent with the written feedback. If the
        Content score is limited because key relationships are unclear, explain
        that specifically in the Content feedback.

      FEEDBACK:
      - Write a short, encouraging overall summary in simple English.
      - Provide useful feedback for all seven assessment areas.
      - Keep advice suitable for an A1/A2 learner and focus on a few achievable
        improvements.
      - Explain what the student did well and what they can try next.
      - Do not mention PTE, Pearson, official examination scores or high-score targets.

      MODEL ANSWER:
      - Write a clear, accurate short summary of the source suitable for ${level}.
      - Use common vocabulary and simple sentence structures.
      - Do not require the student to reproduce this wording exactly.

      Return the result as a JSON object with:
      - overall (number, 0-90)
      - feedback (string, summary)
      - sectionFeedback (object with keys: content, grammar, vocabulary, spelling, structure, form, linguisticRange. Each value is a helpful coaching string)
      - breakdown (object with keys: grammar, vocabulary, spelling, content, structure, form, linguistic)
      - modelAnswer (string)
      `
      : `
      Act as a strict professional PTE Academic examiner and expert coach.
      Task Type: ${taskType}
      Learner Level: ${level}
      Source Text/Prompt: "${originalTranscript}"
      Student Response: "${userSummary}"

      Your Task:
      Analyze the student's response based on the official PTE Academic scoring rubric (0-90 scale), applying fair expectations for ${level}.

      Scoring Criteria (Strictly Adhere to PTE Standards):
      1. Content (0-90): Does the response cover all key points of the source text?
      2. Form (0-90): Does it meet word count requirements? (Summarize Written: 5-75 words, exactly 1 sentence. Essay: 200-300 words).
      3. Grammar (0-90): Correctness of sentence structure, tenses, and punctuation.
      4. Vocabulary (0-90): Range and precision of academic language used.
      5. Spelling (0-90): Consistency and accuracy.
      6. Structure (0-90): Logical flow and coherence.
      7. Linguistic Range (0-90): Complexity and variety of sentence structures.

      Feedback Requirements:
      - Summary Feedback (3-4 sentences): A professional overview. Explicitly state how this response compares to a PTE "High Score" (79+) target.
      - Section Feedback (Plain English Coaching):
        * For each category (Content, Structure, Form, Grammar, Vocabulary, Spelling, Linguistic), provide 2-3 sentences of coaching.
        * Use simple, actionable language.
        * ALWAYS refer back to specific PTE requirements.
        * Explain exactly WHAT to do to improve (e.g., "To improve your Vocabulary score, replace common words like 'good' with academic synonyms like 'beneficial' or 'advantageous'").

      Return the result as a JSON object with:
      - overall (number, 0-90)
      - feedback (string, summary)
      - sectionFeedback (object with keys: content, grammar, vocabulary, spelling, structure, form, linguisticRange. Each value is a detailed coaching string)
      - breakdown (object with keys: grammar, vocabulary, spelling, content, structure, form, linguistic)
      - modelAnswer (string): Write a top-scoring (90/90) model response for this prompt.

    `;
    const ai = getAI();
    const response = await ai.models.generateContent({
      model: "gemini-3.8-flash",
      contents: prompt,
      config: { 
        responseMimeType: "application/json",
        maxOutputTokens: 8000,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            overall: { type: Type.NUMBER },
            feedback: { type: Type.STRING },
            modelAnswer: { type: Type.STRING },
            sectionFeedback: {
              type: Type.OBJECT,
              properties: {
                content: { type: Type.STRING },
                grammar: { type: Type.STRING },
                vocabulary: { type: Type.STRING },
                spelling: { type: Type.STRING },
                structure: { type: Type.STRING },
                form: { type: Type.STRING },
                linguisticRange: { type: Type.STRING }
              },
              required: ["content", "grammar", "vocabulary", "spelling", "structure", "form", "linguisticRange"]
            },
            breakdown: {
              type: Type.OBJECT,
              properties: {
                grammar: { type: Type.NUMBER },
                vocabulary: { type: Type.NUMBER },
                spelling: { type: Type.NUMBER },
                content: { type: Type.NUMBER },
                structure: { type: Type.NUMBER },
                form: { type: Type.NUMBER },
                linguistic: { type: Type.NUMBER }
              },
              required: ["grammar", "vocabulary", "spelling", "content", "structure", "form", "linguistic"]
            }
          },
          required: ["overall", "feedback", "sectionFeedback", "breakdown", "modelAnswer"]
        }
      }
    });

    let rawText = response.text || "{}";
    rawText = rawText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const res = JSON.parse(rawText);
    return {
      overall: res.overall || 0,
      feedback: res.feedback || "Analysis complete.",
      modelAnswer: res.modelAnswer || "",
      sectionFeedback: res.sectionFeedback,
      breakdown: res.breakdown
    };
  } catch (error) {
    console.error("AI Writing Analysis Error:", error);
    throw error;
  }
};

/**
 * Get personalized chat response for PTE-related queries.
 */
export const getPTEChatResponse = async (messages: { role: 'user' | 'model', content: string }[]) => {
  try {
    const ai = getAI();
    
    const contents = messages.map(m => ({
      role: m.role === 'user' ? 'user' : 'model',
      parts: [{ text: m.content }]
    }));

    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: contents,
      config: {
        systemInstruction: `You are an expert PTE (Pearson Test of English) Academic Coach. 
        Your sole purpose is to help students prepare for the PTE exam. 
        You can answer questions about:
        - Exam structure and scoring
        - Tips and strategies for all modules (Speaking, Writing, Reading, Listening)
        - Practice exercises and sample questions
        - Study plans and time management
        - Test center information and booking (general info)
        
        CRITICAL RULES:
        1. If a user asks something unrelated to PTE (e.g., "What's the weather?" or "How to bake a cake?"), politely decline and redirect them back to PTE preparation.
        2. Keep your answers professional, encouraging, and focused on helping the student achieve their target score.
        3. Use clear, concise explanations.
        4. If the user asks about scoring, use the 10-90 scale standard for PTE Academic.
        5. Do not answer questions about other exams like IELTS, TOEFL, etc., except to briefly explain differences if asked specifically about PTE vs others.`
      }
    });

    return response.text || "I'm sorry, I couldn't generate a response.";
  } catch (error) {
    console.error("AI Chat Error:", error);
    throw error;
  }
};
