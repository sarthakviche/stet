# Design notes

How the idea changed before and during the build. The reviewers mentioned here were AI models asked to argue from different positions. They are not users, and nobody outside the project has reviewed it yet.

## The idea

Three ideas went to five AI reviewers. Four of five preferred undoing the effects of a wrong fact, and all five had conditions. After the changes below, all five agreed to build it.

| Objection | What changed |
|---|---|
| You cannot know what an action depended on | Actions must name their facts, the gateway checks them, and anything uncertain goes to a person |
| "Works with any agent and any tool" is not credible | One company, twelve tools, a hand-written way back for each |
| A benchmark on your own example proves little | It compares with restoring everything, includes agents that forget, and says what it does not measure |
| Nothing can be kept in a stateless function | The signed journal is the only state, and the browser holds it |
| Too much jargon | The page starts with an odd invoice, not with a graph |

## The hardest part

The first version followed the named reasons only. When agents forgot to name one reason in twenty, 4.7% of the affected actions slipped through unnoticed. That is the worst kind of failure here: a repair that looks finished.

The fix was a second pass that starts from the other end. Whatever an agent had been shown is the most it could have acted on. Actions between the two passes are uncertain, so a person decides. In the same test, nothing slips through now. The cost is measured too: about six questions per run that turn out not to matter.

## After an adversarial review

A second round of simulated reviewers looked at the working product.

- *"Can an agent approve its own repair?"* Agents now have separate tokens and no such tool, and a test tries it.
- *"Can I check the journal without trusting you?"* It is signed with a public-key signature, and a separate script checks it.
- *"What does it cost me if I restore a backup instead?"* The plan now shows this first.
- *"Where does it stop working?"* That has its own section on the page and in the README.

## Look

Set in Geist, black on white, with one red. Red means only one thing: something the mistake touched. The dotted line under everything that stays is the real proofreader's mark for "stet".
