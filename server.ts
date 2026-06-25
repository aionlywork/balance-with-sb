import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import { equationsList } from "./src/data/equations";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json());

// Initialize Gemini SDK with User-Agent header for telemetry
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

// Cute local tutor tip generator fallback
function getLocalTutorAdvice(userCoefficients: any, equation: any): string {
  try {
    const { reactants: userReactants, products: userProducts } = userCoefficients;
    
    // Calculate reactant atom counts
    const getReactantAtomCount = (element: string) => {
      let total = 0;
      equation.reactants.forEach((part: any, idx: number) => {
        const coeff = userReactants[idx] !== undefined ? Number(userReactants[idx]) : 1;
        const count = part.atoms[element] || 0;
        total += coeff * count;
      });
      return total;
    };

    // Calculate product atom counts
    const getProductAtomCount = (element: string) => {
      let total = 0;
      equation.products.forEach((part: any, idx: number) => {
        const coeff = userProducts[idx] !== undefined ? Number(userProducts[idx]) : 1;
        const count = part.atoms[element] || 0;
        total += coeff * count;
      });
      return total;
    };

    // Find unique elements
    const elementsSet = new Set<string>();
    equation.reactants.forEach((part: any) => {
      Object.keys(part.atoms).forEach((el) => elementsSet.add(el));
    });
    const elements = Array.from(elementsSet);

    const unbalanced: { element: string; left: number; right: number }[] = [];
    elements.forEach((el) => {
      const left = getReactantAtomCount(el);
      const right = getProductAtomCount(el);
      if (left !== right) {
        unbalanced.push({ element: el, left, right });
      }
    });

    if (unbalanced.length === 0) {
      return "Arrey waah! 🌟 Everything is perfectly balanced. Let's click 'Check Balance' to verify your answers!";
    }

    // Sort to prioritize metal/non-metal over H and O
    const elementPriority = (el: string) => {
      if (el === "O") return 4;
      if (el === "H") return 3;
      // Common metals
      const metals = ["Fe", "Mg", "Al", "Na", "Ca", "Ba", "Zn", "Pb", "Cu", "Mn", "K"];
      if (metals.includes(el)) return 1;
      return 2;
    };

    unbalanced.sort((a, b) => elementPriority(a.element) - elementPriority(b.element));

    const target = unbalanced[0];
    const elName = target.element;
    const leftStr = `${target.left} atom${target.left > 1 ? "s" : ""}`;
    const rightStr = `${target.right} atom${target.right > 1 ? "s" : ""}`;

    let tip = "";
    if (elName === "O") {
      tip = "Oxygens can be tricky! Try balancing the other atoms first, then look at molecules like O₂ or H₂O.";
    } else if (elName === "H") {
      tip = "Hydrogen is best balanced after metals and non-metals. Look at the hydrogen containing molecules on both sides!";
    } else {
      tip = `Start with ${elName}! Look at the molecules containing ${elName} and try adjusting their coefficients.`;
    }

    return `Sunil Bhaiya is here! 🧪 Let's check: you have ${leftStr} of ${elName} on the left, but ${rightStr} on the right. ${tip} You are doing great, keep going! 🌸`;
  } catch (err) {
    return "Hey champ! You are very close to the balanced equation. Double-check the total atom count on both sides to balance it perfectly!";
  }
}

// API Routes
app.post("/api/ai-tutor", async (req, res) => {
  try {
    const { userCoefficients, equation } = req.body;

    if (!userCoefficients || !equation) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    const { reactants: userReactants, products: userProducts } = userCoefficients;
    const reactantFormulas = equation.reactants.map((r: any) => r.formula).join(" + ");
    const productFormulas = equation.products.map((p: any) => p.formula).join(" + ");

    const prompt = `You are Professor SB, a world-class, supportive, enthusiastic, and gamified Chemistry teacher guiding Class 10 CBSE/ICSE board students.
The student is trying to balance the chemical equation: ${equation.name}
Full reaction: ${reactantFormulas} → ${productFormulas}

Correct Balanced Coefficients:
Reactants: [${equation.balancedReactantCoefficients.join(", ")}]
Products: [${equation.balancedProductCoefficients.join(", ")}]

Student's Current Coefficients:
Reactants: [${userReactants.join(", ")}]
Products: [${userProducts.join(", ")}]

Please analyze the student's current unbalanced state. Tell them:
1. Identify which specific element(s) are currently unbalanced. Mention the count of atoms on left vs right side (e.g. "You have 4 Hydrogen atoms on the left, but only 2 on the right").
2. Provide a supportive, highly educational tip or chemical shortcut to guide them to correct it (e.g., "Try balancing Hydrogen next, or look at how Chlorine is diatomic").
3. DO NOT reveal the exact final coefficient array values directly, unless they are extremely close. Make it feel like a supportive game tutor!
Keep your response short (maximum 3 sentences), engaging, and encouraging! Use formatting or chemical notation.`;

    let adviceText = "";

    try {
      // Primary attempt with gemini-3.5-flash
      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
      });
      adviceText = response.text || "";
    } catch (primaryError) {
      console.warn("Primary AI Tutor model failed, trying fallback gemini-3.1-flash-lite...", primaryError);
      try {
        // Secondary attempt with gemini-3.1-flash-lite
        const responseFallback = await ai.models.generateContent({
          model: "gemini-3.1-flash-lite",
          contents: prompt,
        });
        adviceText = responseFallback.text || "";
      } catch (secondaryError) {
        console.error("Secondary AI Tutor model failed, falling back to local heuristic tutor...", secondaryError);
        // Direct local heuristic fallback!
        adviceText = getLocalTutorAdvice(userCoefficients, equation);
      }
    }

    res.json({ advice: adviceText });
  } catch (error: any) {
    console.error("AI Tutor Route Error:", error);
    res.status(500).json({ error: "Failed to get tutor advice", details: error.message });
  }
});

app.post("/api/generate-practice", async (req, res) => {
  try {
    const { difficulty } = req.body;
    const prompt = `Generate a realistic chemical equation for Class 10 board prep of difficulty ${difficulty || "Medium"}.
Return a raw JSON object matching this schema exactly:
{
  "name": "Reaction Name",
  "category": "Combination" | "Decomposition" | "Displacement" | "Double Displacement",
  "reactants": [{ "formula": "H2", "atoms": { "H": 2 } }],
  "products": [{ "formula": "H2O", "atoms": { "H": 2, "O": 1 } }],
  "balancedReactantCoefficients": [2, 1],
  "balancedProductCoefficients": [2],
  "hints": ["First Hint", "Second Hint"]
}
Only return the JSON block, no markdown formatting or backticks.`;

    let equationData;
    try {
      // First try Gemini 3.5-flash
      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
        },
      });
      equationData = JSON.parse(response.text || "{}");
    } catch (primaryError) {
      console.warn("Primary Gemini 3.5 Flash failed, attempting fallback Gemini 3.1 Flash Lite...", primaryError);
      try {
        // Fallback to gemini-3.1-flash-lite
        const responseFallback = await ai.models.generateContent({
          model: "gemini-3.1-flash-lite",
          contents: prompt,
          config: {
            responseMimeType: "application/json",
          },
        });
        equationData = JSON.parse(responseFallback.text || "{}");
      } catch (secondaryError) {
        console.error("Secondary Gemini 3.1 Flash Lite failed, utilizing local board equation fallback...", secondaryError);
        
        // Final fallback: Pick from our curated equations list matching the requested difficulty
        const matchingEquations = equationsList.filter(
          (eq) => eq.difficulty.toLowerCase() === (difficulty || "Medium").toLowerCase()
        );
        const pool = matchingEquations.length > 0 ? matchingEquations : equationsList;
        // Select a random one
        const selected = pool[Math.floor(Math.random() * pool.length)];
        
        // Create a copy but assign a new unique ID to make it feel fresh
        equationData = {
          ...selected,
          id: `gen_${selected.id}_${Date.now()}`,
        };
      }
    }

    // Validate and sanitize the generated or fallback equation to match ChemicalEquation interface
    if (equationData) {
      if (!equationData.id) {
        equationData.id = `practice_${Date.now()}`;
      }
      if (!equationData.difficulty) {
        equationData.difficulty = difficulty || "Medium";
      }
      if (equationData.reactants && Array.isArray(equationData.reactants)) {
        if (!equationData.defaultReactantCoefficients) {
          equationData.defaultReactantCoefficients = equationData.reactants.map(() => 1);
        }
      } else {
        equationData.reactants = [];
        equationData.defaultReactantCoefficients = [];
      }
      if (equationData.products && Array.isArray(equationData.products)) {
        if (!equationData.defaultProductCoefficients) {
          equationData.defaultProductCoefficients = equationData.products.map(() => 1);
        }
      } else {
        equationData.products = [];
        equationData.defaultProductCoefficients = [];
      }
      if (!equationData.hints || !Array.isArray(equationData.hints)) {
        equationData.hints = [
          "Look at the elements present on both sides.",
          "Balance the metal atoms first, followed by non-metals, hydrogen, and oxygen."
        ];
      }
      if (!equationData.balancedReactantCoefficients || !Array.isArray(equationData.balancedReactantCoefficients)) {
        equationData.balancedReactantCoefficients = equationData.reactants.map(() => 1);
      }
      if (!equationData.balancedProductCoefficients || !Array.isArray(equationData.balancedProductCoefficients)) {
        equationData.balancedProductCoefficients = equationData.products.map(() => 1);
      }
    }

    res.json(equationData);
  } catch (error: any) {
    console.error("AI Practice Gen Error:", error);
    res.status(500).json({ error: "Failed to generate practice", details: error.message });
  }
});

// Vite Middleware/Static Hosting Setup
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
});
