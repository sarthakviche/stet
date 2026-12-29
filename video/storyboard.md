# Demo video storyboard

1920 × 1080, 2:57, captions with quiet generated sound, no voice. Geist throughout. Recordings are the real product in use; dark scenes use the gateway's own replies, the test names, and figures from `bench/results.json`.

| # | Time | Kind | What we see | Point |
|---|---|---|---|---|
| 1 | 0:00 | Recording | The invoice. The camera moves in on the circled €1.75 | One agent misread a price, four acted on it |
| 2 | 0:10 | Motion | "Undo everything" is struck out, then the name | Undo what was wrong, let the rest stand |
| 3 | 0:19 | Recording | From the invoice back to the line in the price list | Every action names its facts |
| 4 | 0:37 | Recording | The right value, the plan, the marked-up list | 10 go, 22 stand, nothing has changed yet |
| 5 | 1:02 | Recording | The repair runs | Credit notes, corrections, one order now held |
| 6 | 1:22 | Recording | The result | Same as a clean run; the bank transfer goes to a person |
| 7 | 1:36 | Motion | The gateway refuses twice, then accepts | No reason, no action |
| 8 | 1:47 | Motion | 32 dots: reasons first, then what agents had been shown | What is uncertain goes to a person |
| 9 | 2:01 | Motion | Test output | Cut the power after any step |
| 10 | 2:10 | Motion | Claude's calls over MCP, made again for the recording | Outside agents |
| 11 | 2:18 | Recording | The self-hosted page: five go, five need a decision | Stet will not guess |
| 12 | 2:33 | Motion | The old value is refused | It cannot come back |
| 13 | 2:38 | Motion | 64 of 64; 347 against 1,690; one reason in five forgotten | Measured, and with what |
| 14 | 2:51 | Motion | Name, address, source | |

`record.cjs` records, `compose.py` adds camera, pointer and captions, `motion.cjs` draws the dark scenes, `finish.py` joins them.
