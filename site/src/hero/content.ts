import type { Story } from './story';

export const product = {
  "name": "Harness SPI",
  "logo": "/identity/logo.svg",
  "harness": "Codex",
  "headline": [
    "One contract.",
    "Many providers."
  ],
  "intro": "Define a capability once. Discover, verify and switch between local providers without changing the code that uses them.",
  "primary": {
    "label": "Get started",
    "href": "/docs/getting-started/quickstart"
  },
  "secondary": {
    "label": "Open playground",
    "href": "/playground"
  }
} as const;

export const stories = [
  {
    "key": "a",
    "index": 0,
    "title": "Word jam",
    "summary": "A plain-language provider rewrites a tangled release note through a text contract.",
    "cues": [
      {
        "at": 0,
        "speaker": "Grok",
        "text": "Prior to deployment, utilize the script."
      },
      {
        "at": 2.3,
        "speaker": "Gemini",
        "text": "Your note is wrapping around my desk."
      },
      {
        "at": 4.7,
        "speaker": "Dev",
        "text": "Use the plain-English provider."
      },
      {
        "at": 8.5,
        "speaker": "Provider",
        "text": "Before deployment, use the script."
      },
      {
        "at": 11,
        "speaker": "Gemini",
        "text": "Shorter text. Same contract. Free again!"
      }
    ],
    "dialogue": [
      "Can you put the deployment note into plain English?",
      "Before deployment, use the script.",
      "Which words did the provider change?",
      "It changed “Prior to” to “Before” and “utilize” to “use”."
    ]
  },
  {
    "key": "b",
    "index": 1,
    "title": "Change of voice",
    "summary": "A developer compares two text providers without editing the caller or changing bindings.",
    "cues": [
      {
        "at": 0,
        "speaker": "Dev",
        "text": "Can we try another style for this note?"
      },
      {
        "at": 2.6,
        "speaker": "Grok",
        "text": "Compare the same call with both providers."
      },
      {
        "at": 4.7,
        "speaker": "Plain English",
        "text": "Use the verification script."
      },
      {
        "at": 8.7,
        "speaker": "Executive",
        "text": "BOTTOM LINE — use the verification script."
      },
      {
        "at": 11.9,
        "speaker": "Dev",
        "text": "Both results fit. Bindings unchanged."
      }
    ],
    "dialogue": [
      "How does the verification note read in plain English?",
      "Use the verification script.",
      "Can you try the executive voice too, without changing my default?",
      "It adds “BOTTOM LINE” up front. Your default hasn’t changed."
    ]
  },
  {
    "key": "c",
    "index": 2,
    "title": "The nine-light test",
    "summary": "The bundled executive voice provider runs the contract’s conformance suite.",
    "cues": [
      {
        "at": 0,
        "speaker": "Dev",
        "text": "Does this provider meet the contract?"
      },
      {
        "at": 2,
        "speaker": "Claude",
        "text": "Run the voice-profile test suite."
      },
      {
        "at": 5,
        "speaker": "Test bench",
        "text": "Checking required and optional features."
      },
      {
        "at": 8,
        "speaker": "Test bench",
        "text": "Now try an unknown operation."
      },
      {
        "at": 10,
        "speaker": "Claude",
        "text": "All nine checks passed."
      }
    ],
    "dialogue": [
      "Does the executive voice pass the contract checks?",
      "All nine checks that ran passed. One optional check was skipped.",
      "Which one was skipped?",
      "The missing-text check. The provider accepted an empty request."
    ]
  }
] as const satisfies readonly [Story, Story, Story];
