import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { SaveTestDto } from './dto';

const answer = (committees: number) => ({
  id: randomUUID(),
  text: 'An answer',
  points: Array.from({ length: committees }, () => ({
    committeeId: randomUUID(),
    points: 1,
  })),
});
const errorsFor = (committees: number) =>
  validateSync(
    plainToInstance(SaveTestDto, {
      intro: '',
      questions: [
        {
          id: randomUUID(),
          text: 'Q',
          answers: [answer(committees), answer(0)],
        },
      ],
    }),
  );

describe('SaveTestDto', () => {
  // The seeded first question gives +1 to every technical committee (8 today).
  it('accepts an answer that gives points to many committees', () => {
    expect(errorsFor(8)).toEqual([]);
  });

  it('still caps the points per answer', () => {
    expect(errorsFor(31)).not.toEqual([]);
  });
});
