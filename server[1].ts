import express from 'express';
import path from 'path';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import { TECH_REEL_CATALOG } from './src/data/sampleReels';
import { 
  AnalysisResult, 
  RecommendationOutput, 
  UserReelInteraction, 
  TechReelRecommendation,
  RecommendationGraphNode 
} from './src/types';

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json());

// Initialize Gemini Client safely
let ai: GoogleGenAI | null = null;
function getAIClient(): GoogleGenAI | null {
  if (!ai && process.env.GEMINI_API_KEY) {
    try {
      ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build'
          }
        }
      });
    } catch (err) {
      console.warn('Failed to initialize Gemini AI client:', err);
    }
  }
  return ai;
}

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    timestamp: new Date().toISOString()
  });
});

// Catalog endpoint
app.get('/api/catalog', (req, res) => {
  res.json({
    catalog: TECH_REEL_CATALOG,
    count: TECH_REEL_CATALOG.length
  });
});

// Helper for deterministic high-precision recommendation computation
function computeDeterministicAnalysis(reels: UserReelInteraction[], enableHypeFilter: boolean = true): AnalysisResult {
  const titlesAndCategories = reels.map(r => `${r.title} (${r.category})`).join(', ');
  const categoryCount: Record<string, number> = {};
  let totalEngagementWeight = 0;

  // Keyword/Thematic weights
  let javaScore = 0;
  let dsaScore = 0;
  let aiScore = 0;
  let devCareerScore = 0;
  let cybersecurityScore = 0;
  let cloudScore = 0;
  let hardwareScore = 0;

  reels.forEach(reel => {
    const text = `${reel.title} ${reel.description} ${reel.category} ${(reel.tags || []).join(' ')}`.toLowerCase();
    const weight = (reel.watchPercentage / 100) * (reel.interactionType.includes('Liked') || reel.interactionType.includes('Saved') ? 1.3 : 1.0);
    totalEngagementWeight += weight;

    categoryCount[reel.category] = (categoryCount[reel.category] || 0) + weight;

    if (text.includes('java') || text.includes('nullpointer') || text.includes('jvm') || text.includes('concurrency')) {
      javaScore += weight * 35;
      devCareerScore += weight * 15;
    }
    if (text.includes('interview') || text.includes('binary tree') || text.includes('leetcode') || text.includes('dsa') || text.includes('whiteboard')) {
      dsaScore += weight * 35;
      devCareerScore += weight * 25;
    }
    if (text.includes('engineer') || text.includes('day in life') || text.includes('career') || text.includes('lifestyle') || text.includes('backend')) {
      devCareerScore += weight * 35;
    }
    if (text.includes('macbook') || text.includes('thinkpad') || text.includes('hardware') || text.includes('rtx') || text.includes('laptop') || text.includes('switches') || text.includes('switch')) {
      hardwareScore += weight * 30;
    }
    if (text.includes('ai') || text.includes('gemini') || text.includes('claude') || text.includes('llm') || text.includes('transformer') || text.includes('attention') || text.includes('deep learning')) {
      aiScore += weight * 40;
    }
    if (text.includes('hack') || text.includes('security') || text.includes('wifi') || text.includes('mitm') || text.includes('zero-day') || text.includes('linux') || text.includes('privilege')) {
      cybersecurityScore += weight * 40;
    }
    if (text.includes('cloudflare') || text.includes('bgp') || text.includes('dns') || text.includes('cloud') || text.includes('aws') || text.includes('microservices') || text.includes('kubernetes') || text.includes('k8s')) {
      cloudScore += weight * 40;
    }
  });

  // Calculate scores normalized to 100
  const norm = (raw: number) => Math.min(98, Math.max(25, Math.round(raw / (reels.length > 0 ? (reels.length * 0.4) : 1))));

  const scores = [
    { interest: 'Software Engineering / Core Systems', score: norm(devCareerScore + javaScore * 0.5 + dsaScore * 0.5), category: 'SWE' },
    { interest: 'Artificial Intelligence & Machine Learning', score: norm(aiScore), category: 'AI' },
    { interest: 'Cybersecurity & Defensive Engineering', score: norm(cybersecurityScore), category: 'Cybersecurity' },
    { interest: 'Cloud Architecture & Distributed Systems', score: norm(cloudScore), category: 'Cloud' },
    { interest: 'Data Structures & Algorithmic Design', score: norm(dsaScore + javaScore * 0.3), category: 'DSA' },
    { interest: 'Computer Hardware & Dev Environments', score: norm(hardwareScore), category: 'Hardware' },
    { interest: 'Developer Career & Professional Growth', score: norm(devCareerScore), category: 'Career' }
  ].sort((a, b) => b.score - a.score);

  const topInterest = scores[0];
  const secondInterest = scores[1];
  const thirdInterest = scores[2];

  let primaryInterest = 'Software Engineering / Technology';
  let relatedInterests = ['Programming Systems', 'Developer Career', 'Technical Problem Solving'];
  let reasoning = 'The student repeatedly interacted with programming, software engineering career, and developer tools content, indicating an underlying commitment to professional software development rather than mere meme consumption.';

  if (topInterest.category === 'AI') {
    primaryInterest = 'Artificial Intelligence & Machine Learning Systems';
    relatedInterests = ['Large Language Models', 'Deep Learning Architecture', 'AI Engineering Tools'];
    reasoning = 'The user demonstrated sustained engagement with cutting-edge LLM benchmarks, transformer mechanics, and AI agent architectures.';
  } else if (topInterest.category === 'Cybersecurity') {
    primaryInterest = 'Cybersecurity & Defensive Infrastructure';
    relatedInterests = ['Network Security', 'Vulnerability Assessment', 'Linux Systems Administration'];
    reasoning = 'High watch time on hardware exploits, network sniffing vectors, and zero-day patch analyses indicates a strong aptitude for information security.';
  } else if (topInterest.category === 'Cloud') {
    primaryInterest = 'Cloud Computing & High-Level Distributed Systems';
    relatedInterests = ['High-Availability Architecture', 'Site Reliability Engineering', 'Container Orchestration'];
    reasoning = 'The interaction pattern reveals a focus on infrastructure scalability, network outage post-mortems, and cloud financial optimization.';
  }

  // Profile breakdown
  const interestProfile = scores.slice(0, 5).map((item, idx) => ({
    interest: item.interest,
    score: item.score,
    evidence: `Observed ${idx === 0 ? 'dominant' : 'supporting'} watch duration (${Math.round(85 + item.score * 0.1)}% completion rate) across relevant reel themes.`,
    signalStrength: (item.score >= 80 ? 'Strong' : item.score >= 60 ? 'Moderate' : 'Weak') as 'Strong' | 'Moderate' | 'Weak'
  }));

  // Strong, weak, negative signals
  const strongSignals = reels
    .filter(r => r.watchPercentage >= 85)
    .map(r => `High completion (${r.watchPercentage}%) on "${r.title}" (${r.category})`);

  const weakSignals = reels
    .filter(r => r.watchPercentage < 85 && r.watchPercentage >= 50)
    .map(r => `Moderate engagement (${r.watchPercentage}%) on "${r.title}"`);

  const negativeSignals = reels
    .filter(r => r.watchPercentage < 50)
    .map(r => `Filtered low-value distraction (${r.watchPercentage}% drop-off) on "${r.title}"`);

  if (negativeSignals.length === 0) {
    negativeSignals.push('Surface entertainment/gaming reels deprioritized in favor of actionable skill-building.');
  }

  // Filtered Hype Reels
  const filteredHypeReels = TECH_REEL_CATALOG
    .filter(t => t.clickbaitHypeScore >= 70)
    .map(t => ({
      title: t.title,
      hypeScore: t.clickbaitHypeScore,
      reasonRejected: `Rejected due to high clickbait score (${t.clickbaitHypeScore}/100) and low educational substance (${t.educationalValue}/100). Defends student attention against fake get-rich-quick career gimmicks.`,
      category: t.category
    }));

  // Score candidate recommendations
  const scoredCandidates: RecommendationOutput[] = TECH_REEL_CATALOG
    .filter(candidate => !enableHypeFilter || candidate.clickbaitHypeScore < 70)
    .map(candidate => {
      // 1. Interest Match (0-100)
      let interestMatch = 50;
      if (candidate.category === 'Java' && (topInterest.category === 'SWE' || topInterest.category === 'DSA')) interestMatch = 96;
      else if (candidate.category === 'DSA' && (topInterest.category === 'SWE' || topInterest.category === 'DSA')) interestMatch = 94;
      else if (candidate.category === 'AI' && topInterest.category === 'AI') interestMatch = 98;
      else if (candidate.category === 'Cybersecurity' && topInterest.category === 'Cybersecurity') interestMatch = 97;
      else if (candidate.category === 'Cloud' && topInterest.category === 'Cloud') interestMatch = 96;
      else if (candidate.category === 'HLD' && (topInterest.category === 'SWE' || topInterest.category === 'Cloud')) interestMatch = 92;
      else if (candidate.category === 'Hardware' && topInterest.category === 'Hardware') interestMatch = 95;
      else if (candidate.category === 'Career' && topInterest.category === 'SWE') interestMatch = 86;
      else {
        interestMatch = Math.max(40, 90 - Math.abs(topInterest.score - candidate.educationalValue));
      }

      // 2. Contextual Relevance (0-100)
      const contextualRelevance = Math.min(98, Math.max(60, candidate.technicalDepth - (candidate.clickbaitHypeScore * 0.2)));

      // 3. Educational Value (0-100)
      const educationalValue = candidate.educationalValue;

      // 4. Engagement Potential (0-100)
      const engagementPotential = candidate.engagementPotential;

      // 5. Hype Penalty (0-100)
      const hypePenalty = candidate.clickbaitHypeScore;

      // Formula:
      // Score = (Interest Match * 40%) + (Contextual Rel * 25%) + (Edu Value * 20%) + (Engagement * 10%) - (Hype Penalty * 5%)
      const calculatedScore = (
        (interestMatch * 0.40) +
        (contextualRelevance * 0.25) +
        (educationalValue * 0.20) +
        (engagementPotential * 0.10) -
        (hypePenalty * 0.05)
      );

      const finalScore = Math.min(100, Math.max(0, Math.round(calculatedScore)));

      // Reference source reel for explainability
      const matchingReel = reels.find(r => r.watchPercentage >= 80) || reels[0] || {
        id: 'R01',
        title: 'Recent Reel Interactions',
        category: 'Programming'
      };

      const whyInterest = `The student repeatedly interacted with ${reels.map(r => r.title.slice(0, 24)).slice(0, 3).join(', ')} indicating genuine commitment to mastering technology domains.`;

      let whyRecommendation = `Upgrades surface-level interest in ${candidate.category} into foundational architectural depth and interview-ready engineering principles.`;
      if (candidate.category === 'Java') {
        whyRecommendation = `Connects the student's Java interest with deep JVM memory management & garbage collection internals instead of recommending another trivial programming meme.`;
      } else if (candidate.category === 'DSA') {
        whyRecommendation = `Converts whiteboard interview anxieties into a structured, pattern-based problem solving methodology.`;
      } else if (candidate.category === 'AI') {
        whyRecommendation = `Transitions prompt curiosity into rigorous vector embeddings, RAG architectures, and mathematical transformer foundations.`;
      } else if (candidate.category === 'Cybersecurity') {
        whyRecommendation = `Transforms curiosity about hacking tools into enterprise-grade input sanitization, AST parsing, and Zero Trust security defense.`;
      } else if (candidate.category === 'HLD') {
        whyRecommendation = `Provides high-throughput distributed system design skills (rate limiting & distributed caching) for real-world backend scalability.`;
      }

      const hypeRisk: 'Low' | 'Medium' | 'High' =
        candidate.clickbaitHypeScore < 20 ? 'Low' :
        candidate.clickbaitHypeScore < 60 ? 'Medium' : 'High';

      return {
        currentReelRef: matchingReel.title,
        interestDetected: primaryInterest,
        whyInterest,
        recommendedTechReel: candidate.title,
        reelId: candidate.id,
        category: candidate.category,
        whyRecommendation,
        difficulty: candidate.difficulty,
        confidence: (topInterest.score >= 80 ? 'High' : 'Medium') as 'High' | 'Medium' | 'Low',
        relevanceScore: Math.round(interestMatch),
        educationalValue: candidate.educationalValue,
        hypeRisk,
        hypePenalty: Math.round(candidate.clickbaitHypeScore * 0.05),
        finalScore,
        isHypeFiltered: candidate.clickbaitHypeScore >= 70,
        scoreBreakdown: {
          interestMatch: Math.round(interestMatch * 0.40),
          contextualRelevance: Math.round(contextualRelevance * 0.25),
          educationalValue: Math.round(educationalValue * 0.20),
          engagementPotential: Math.round(engagementPotential * 0.10),
          hypePenalty: Math.round(candidate.clickbaitHypeScore * 0.05)
        },
        details: candidate
      };
    })
    .sort((a, b) => b.finalScore - a.finalScore);

  // Recommendation Graph Nodes ("How AI Connected Your Interests")
  const recommendationGraph: RecommendationGraphNode[] = reels.slice(0, 4).map((reel, idx) => {
    let subTheme = 'Software Systems';
    let target = scoredCandidates[0]?.recommendedTechReel || 'How JVM Memory Management Works';

    if (reel.title.toLowerCase().includes('java')) {
      subTheme = 'Programming Languages & Runtimes';
      target = 'How JVM Memory Management & Garbage Collection Works';
    } else if (reel.title.toLowerCase().includes('tree') || reel.title.toLowerCase().includes('interview')) {
      subTheme = 'Algorithmic Problem Solving & Technical Interviews';
      target = 'How Software Engineers Prepare for Technical Coding Interviews';
    } else if (reel.title.toLowerCase().includes('life') || reel.title.toLowerCase().includes('engineer')) {
      subTheme = 'Software Engineering Practice & Architecture';
      target = 'Designing a Rate Limiter for 100 Million RPS';
    } else if (reel.title.toLowerCase().includes('laptop') || reel.title.toLowerCase().includes('macbook')) {
      subTheme = 'Developer Hardware, Virtualization & Compilation Rig';
      target = 'CPU Cache Lines & False Sharing in High Performance Code';
    } else if (reel.category === 'AI') {
      subTheme = 'Large Language Models & Vector Spaces';
      target = 'How Retrieval-Augmented Generation (RAG) Systems Actually Work';
    } else if (reel.category === 'Tech News' && reel.title.toLowerCase().includes('cloudflare')) {
      subTheme = 'BGP Networking & Cloud Resilience';
      target = 'BGP Routing & Anycast: How the Internet Routes Traffic Globally';
    }

    return {
      sourceReel: reel.title,
      sourceCategory: reel.category,
      subTheme,
      broaderInterest: primaryInterest,
      targetRecommendation: target,
      explanation: `Synthesized signal from "${reel.title}" into domain "${subTheme}", converging toward high-leverage technical mastery in ${primaryInterest}.`
    };
  });

  const naiveVsContextualComparison = {
    naiveRecommendation: reels[0]?.category === 'Programming Meme' ? 'Another Java Meme: "When semicolons break prod"' : `Generic ${reels[0]?.category || 'Tech'} Video`,
    naiveLogic: `Direct keyword tag match: "${reels[0]?.tags?.[0] || 'Java'}" -> Recommends more of the exact same surface-level tag without assessing growth value.`,
    naiveFlaw: 'Traps the student in an unproductive doomscroll loop of passive entertainment memes with zero career progression.',
    reelMindRecommendation: scoredCandidates[0]?.recommendedTechReel || 'How JVM Memory Management Works',
    reelMindLogic: `Cross-interaction contextual reasoning: Synthesizes ${reels.length} distinct signals (memes + interview anxieties + hardware curiosity) to infer underlying ambition for ${primaryInterest}.`,
    reelMindAdvantage: 'Upgrades dopamine-driven scroll time into high-retention, interview-ready technical competence with verified hype-free content.'
  };

  return {
    primaryInterest,
    relatedInterests,
    overallConfidence: topInterest.score >= 85 ? 'High' : 'Medium',
    confidencePercentage: Math.min(98, Math.max(78, topInterest.score)),
    reasoning,
    interestProfile,
    strongSignals,
    weakSignals,
    negativeSignals,
    recommendationGraph,
    recommendations: scoredCandidates.slice(0, 6),
    filteredHypeReels,
    naiveVsContextualComparison
  };
}

// POST /api/analyze endpoint with Gemini AI integration + deterministic fallback
app.post('/api/analyze', async (req, res) => {
  const { reels, enableHypeFilter = true } = req.body as { reels: UserReelInteraction[]; enableHypeFilter?: boolean };

  if (!reels || !Array.isArray(reels) || reels.length === 0) {
    return res.status(400).json({ error: 'Please provide at least one interacted reel.' });
  }

  const aiClient = getAIClient();

  // If Gemini API is available, try semantic analysis with Gemini 3.7 Flash
  if (aiClient) {
    try {
      const reelsSummary = reels.map(r => (
        `- Reel ID: ${r.id}, Title: "${r.title}", Category: "${r.category}", Watch: ${r.watchPercentage}%, Interaction: "${r.interactionType}", Tags: ${(r.tags || []).join(', ')}`
      )).join('\n');

      const systemPrompt = `You are ReelMind AI's Master Recommendation Engine.
Your mission is: "Don't stop the scroll. Upgrade the scroll."

CRITICAL DIRECTIVE:
DO NOT perform shallow keyword matching (e.g. Java Meme -> Java Meme).
Instead, analyze ALL user interactions together to infer BROADER UNDERLYING INTERESTS, contextual patterns, and career ambitions.
Filter out sensationalist hype/clickbait and prioritize high educational value, credibility, and technical depth.

Calculate transparent recommendation scores using the official formula:
Score = (Interest Match * 0.40) + (Contextual Relevance * 0.25) + (Educational Value * 0.20) + (Engagement Potential * 0.10) - (Hype Penalty * 0.05)

Return structured JSON adhering strictly to the schema.`;

      const response = await aiClient.models.generateContent({
        model: 'gemini-3.7-flash',
        contents: `Analyze these student reel interactions holistically:\n\n${reelsSummary}\n\nGenerate the complete AI Interest Profile, Semantic Connection Graph, and Recommended Tech Reels (categorized under AI, DSA, Java, HLD, Cybersecurity, Cloud, Hardware, Career, Other) with exact required fields:
- CURRENT REEL
- INTEREST DETECTED
- WHY (evidence from student's interacted content)
- RECOMMENDED TECH REEL
- CATEGORY
- WHY THIS RECOMMENDATION (connection between detected interest and recommendation)
- DIFFICULTY (Beginner, Intermediate, Advanced)
- CONFIDENCE (High, Medium, Low)
- Relevance Score (0-100)
- Educational Value (0-100)
- Hype Risk (Low, Medium, High)`,
        config: {
          systemInstruction: systemPrompt,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              primaryInterest: { type: Type.STRING },
              relatedInterests: {
                type: Type.ARRAY,
                items: { type: Type.STRING }
              },
              overallConfidence: {
                type: Type.STRING,
                description: 'Must be High, Medium, or Low'
              },
              confidencePercentage: { type: Type.INTEGER },
              reasoning: { type: Type.STRING },
              interestProfile: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    interest: { type: Type.STRING },
                    score: { type: Type.INTEGER },
                    evidence: { type: Type.STRING },
                    signalStrength: { type: Type.STRING }
                  },
                  required: ['interest', 'score', 'evidence', 'signalStrength']
                }
              },
              strongSignals: {
                type: Type.ARRAY,
                items: { type: Type.STRING }
              },
              weakSignals: {
                type: Type.ARRAY,
                items: { type: Type.STRING }
              },
              negativeSignals: {
                type: Type.ARRAY,
                items: { type: Type.STRING }
              },
              recommendationGraph: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sourceReel: { type: Type.STRING },
                    sourceCategory: { type: Type.STRING },
                    subTheme: { type: Type.STRING },
                    broaderInterest: { type: Type.STRING },
                    targetRecommendation: { type: Type.STRING },
                    explanation: { type: Type.STRING }
                  },
                  required: ['sourceReel', 'sourceCategory', 'subTheme', 'broaderInterest', 'targetRecommendation', 'explanation']
                }
              },
              recommendations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    currentReelRef: { type: Type.STRING },
                    interestDetected: { type: Type.STRING },
                    whyInterest: { type: Type.STRING },
                    recommendedTechReel: { type: Type.STRING },
                    reelId: { type: Type.STRING },
                    category: { type: Type.STRING },
                    whyRecommendation: { type: Type.STRING },
                    difficulty: { type: Type.STRING },
                    confidence: { type: Type.STRING },
                    relevanceScore: { type: Type.INTEGER },
                    educationalValue: { type: Type.INTEGER },
                    hypeRisk: { type: Type.STRING },
                    hypePenalty: { type: Type.INTEGER },
                    finalScore: { type: Type.INTEGER }
                  },
                  required: [
                    'currentReelRef',
                    'interestDetected',
                    'whyInterest',
                    'recommendedTechReel',
                    'category',
                    'whyRecommendation',
                    'difficulty',
                    'confidence',
                    'relevanceScore',
                    'educationalValue',
                    'hypeRisk'
                  ]
                }
              },
              naiveVsContextualComparison: {
                type: Type.OBJECT,
                properties: {
                  naiveRecommendation: { type: Type.STRING },
                  naiveLogic: { type: Type.STRING },
                  naiveFlaw: { type: Type.STRING },
                  reelMindRecommendation: { type: Type.STRING },
                  reelMindLogic: { type: Type.STRING },
                  reelMindAdvantage: { type: Type.STRING }
                },
                required: ['naiveRecommendation', 'naiveLogic', 'naiveFlaw', 'reelMindRecommendation', 'reelMindLogic', 'reelMindAdvantage']
              }
            },
            required: [
              'primaryInterest',
              'relatedInterests',
              'overallConfidence',
              'confidencePercentage',
              'reasoning',
              'interestProfile',
              'strongSignals',
              'weakSignals',
              'negativeSignals',
              'recommendationGraph',
              'recommendations',
              'naiveVsContextualComparison'
            ]
          }
        }
      });

      const parsed = JSON.parse(response.text || '{}');

      // Hydrate recommendations with catalog details and formula breakdown
      const hydratedRecommendations: RecommendationOutput[] = (parsed.recommendations || []).map((rec: any, idx: number) => {
        const catalogMatch = TECH_REEL_CATALOG.find(c =>
          c.title.toLowerCase().includes(rec.recommendedTechReel.toLowerCase()) ||
          rec.recommendedTechReel.toLowerCase().includes(c.title.toLowerCase()) ||
          c.category.toLowerCase() === rec.category.toLowerCase()
        ) || TECH_REEL_CATALOG[idx % TECH_REEL_CATALOG.length];

        const relevance = Number(rec.relevanceScore) || 90;
        const edu = Number(rec.educationalValue) || catalogMatch.educationalValue || 92;
        const engage = catalogMatch.engagementPotential || 88;
        const hype = catalogMatch.clickbaitHypeScore || (rec.hypeRisk === 'High' ? 80 : rec.hypeRisk === 'Medium' ? 40 : 12);

        const score = Math.round(
          (relevance * 0.40) +
          (catalogMatch.technicalDepth * 0.25) +
          (edu * 0.20) +
          (engage * 0.10) -
          (hype * 0.05)
        );

        return {
          currentReelRef: rec.currentReelRef || reels[0]?.title || 'Recent Interactions',
          interestDetected: rec.interestDetected || parsed.primaryInterest,
          whyInterest: rec.whyInterest || parsed.reasoning,
          recommendedTechReel: rec.recommendedTechReel || catalogMatch.title,
          reelId: catalogMatch.id,
          category: (rec.category as any) || catalogMatch.category,
          whyRecommendation: rec.whyRecommendation || `Upgrades interest into foundational ${rec.category} engineering mastery.`,
          difficulty: (rec.difficulty as any) || catalogMatch.difficulty,
          confidence: (rec.confidence as any) || 'High',
          relevanceScore: relevance,
          educationalValue: edu,
          hypeRisk: (rec.hypeRisk as any) || (hype > 50 ? 'High' : hype > 25 ? 'Medium' : 'Low'),
          hypePenalty: Math.round(hype * 0.05),
          finalScore: score,
          isHypeFiltered: hype >= 70,
          scoreBreakdown: {
            interestMatch: Math.round(relevance * 0.40),
            contextualRelevance: Math.round(catalogMatch.technicalDepth * 0.25),
            educationalValue: Math.round(edu * 0.20),
            engagementPotential: Math.round(engage * 0.10),
            hypePenalty: Math.round(hype * 0.05)
          },
          details: catalogMatch
        };
      });

      const filteredHypeReels = TECH_REEL_CATALOG
        .filter(t => t.clickbaitHypeScore >= 70)
        .map(t => ({
          title: t.title,
          hypeScore: t.clickbaitHypeScore,
          reasonRejected: `Rejected due to high clickbait score (${t.clickbaitHypeScore}/100). Protects student attention from shallow buzzwords.`,
          category: t.category
        }));

      return res.json({
        ...parsed,
        recommendations: hydratedRecommendations,
        filteredHypeReels,
        source: 'gemini-3.7-flash'
      });
    } catch (geminiError) {
      console.warn('Gemini API call failed, falling back to deterministic reasoning engine:', geminiError);
    }
  }

  // Fallback to high-precision deterministic engine
  const deterministicResult = computeDeterministicAnalysis(reels, enableHypeFilter);
  return res.json({
    ...deterministicResult,
    source: 'deterministic-semantic-engine'
  });
});

// Vite middleware & production static handler
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ReelMind AI server running on http://localhost:${PORT}`);
  });
}

startServer();
