/** A Bot's computer exists once its box is created; 'absent' and 'unavailable' mean there is nothing to show yet. */
export const boxExists = (state?: string): boolean => state === 'running' || state === 'stopped'
