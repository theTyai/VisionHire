// Which question the student is looking at right now. Used to tag integrity events
// and to measure time spent per question (for the admin's analytics page).
let currentQuestion: string | null = null;
export const setCurrentQuestion = (id: string | null) => { currentQuestion = id; };
export const getCurrentQuestion = () => currentQuestion;
