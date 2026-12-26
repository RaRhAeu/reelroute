export const DEV_URL = 'http://127.0.0.1:5183/dev/ui.html';

export function createChecker(label) {
  const failures = [];
  let passed = 0;
  return {
    ok(condition, message, detail) {
      if (condition) {
        passed += 1;
      } else {
        failures.push(message);
        console.log(`  FAIL ${message}`, detail === undefined ? '' : JSON.stringify(detail));
      }
    },
    finish(errors = []) {
      console.log(`${label}: ${passed} passed, ${failures.length} failed, ${errors.length} console errors`);
      for (const error of errors) {
        console.log(`  CONSOLE ${error}`);
      }
      return failures.length === 0 && errors.length === 0;
    },
  };
}
