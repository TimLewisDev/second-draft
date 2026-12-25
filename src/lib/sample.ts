import type { ImportResult } from './importer'
import { importText } from './importer'

/** A short made-up book with a few deliberate mistakes and repeated ideas to try things on. */
const SAMPLE = `Chapter 1: The Shed

My grandfather kept a shed at the bottom of the garden, and in it he kept everything he could not bare to throw away. There were jars of screws, a wireless with no back, and three clocks which had each stopped at a different hour.

He never fixed them. When I asked him why, he said that a broken clock was still right twice a day, which was more then he could say for most people.

I have come to think that we hold on to things because we are afraid of forgetting. The clocks were not clocks to him. They was a way of keeping hold of the people who had wound them.

Chapter 2: The Letters

After he died it was me who cleared the shed. It took four weekends. Behind the paint tins I found a biscuit tin full of letters, tied up with garden string.

They were from my grandmother, written the year before they were married. Her handwriting leaned forward, as if it was in a hurry to get to him.

It struck me then that people keep objects because they fear losing their memories. An old letter is never just paper. It is a way of holding on to whoever wrote it.

Chapter 3: Winding

I took one of the clocks home. A man in the next town cleaned the movement and showed me how to wind it, slowly, and never past the point where it pushes back.

It keeps poor time. I set it right on Sundays, and by the following Saturday its ten minutes behind, and I find I do not mind this at all.

My daughter asked me last week why I bother with it. I told her that a broken clock is right twice a day. She looked at me as though I had said something very old.`

export const sampleBook = (): ImportResult => ({ ...importText(SAMPLE), title: 'The Clock Shed (sample)' })
