import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { type Options, RRule } from 'rrule';
import { givesDates, isStepping } from '../recurrence.service';

@ValidatorConstraint({ async: false })
export class IsTimezoneConstraint implements ValidatorConstraintInterface {
  validate(timezone: string, _args: ValidationArguments) {
    try {
      // Use Intl to validate timezone
      Intl.DateTimeFormat(undefined, { timeZone: timezone });
      return true;
    } catch {
      return false;
    }
  }

  defaultMessage(_args: ValidationArguments) {
    return 'Timezone ($value) is not valid';
  }
}

export function IsTimezone(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName: propertyName,
      options: validationOptions,
      constraints: [],
      validator: IsTimezoneConstraint,
    });
  };
}

/** One occurrence is followed per day: more than hourly only costs time, up to a frozen server. */
const MAX_OCCURRENCES_PER_DAY = 24;

function occurrencesPerDay(options: Partial<Options>): number {
  if (!((options.freq ?? Infinity) <= RRule.DAILY)) return Infinity;
  return [options.byhour, options.byminute, options.bysecond]
    .map((values) => (Array.isArray(values) ? values.length : 1))
    .reduce((total, count) => total * count, 1);
}

@ValidatorConstraint({ async: false })
export class IsRRuleConstraint implements ValidatorConstraintInterface {
  validate(rruleString: string, _args: ValidationArguments) {
    try {
      if (!rruleString) return false;
      const options = RRule.parseString(rruleString);
      return (
        occurrencesPerDay(options) <= MAX_OCCURRENCES_PER_DAY &&
        isStepping(options) &&
        // Every seven days, on Mondays: the first day decides, and it is not known here.
        givesDates({ ...options, interval: 1 }, new Date())
      );
    } catch {
      return false;
    }
  }

  defaultMessage(_args: ValidationArguments) {
    return 'RRule string ($value) is not valid';
  }
}

export function IsRRule(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName: propertyName,
      options: validationOptions,
      constraints: [],
      validator: IsRRuleConstraint,
    });
  };
}

@ValidatorConstraint({ async: false })
export class IsHHmmConstraint implements ValidatorConstraintInterface {
  validate(timeString: string, _args: ValidationArguments) {
    if (!timeString) return false;
    return /^([0-1]?[0-9]|2[0-3]):[0-5][0-9]$/.test(timeString);
  }

  defaultMessage(_args: ValidationArguments) {
    return 'Time ($value) must be in HH:mm format';
  }
}

export function IsHHmm(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName: propertyName,
      options: validationOptions,
      constraints: [],
      validator: IsHHmmConstraint,
    });
  };
}
