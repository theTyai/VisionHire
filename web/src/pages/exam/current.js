// Which question the student is looking at right now. Used to tag integrity events
// and to measure time spent per question (for the admin's analytics page).
let currentQuestion = null;
export const setCurrentQuestion = (id) => {
  currentQuestion = id;
};
export const getCurrentQuestion = () => currentQuestion;
