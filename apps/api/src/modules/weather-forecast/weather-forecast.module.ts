import { Module } from '@nestjs/common';
import { QweatherConfigService } from './qweather-config.service.js';
import { WeatherForecastController } from './weather-forecast.controller.js';
import { WeatherForecastService } from './weather-forecast.service.js';

@Module({
  controllers: [WeatherForecastController],
  providers: [WeatherForecastService, QweatherConfigService],
  exports: [WeatherForecastService, QweatherConfigService],
})
export class WeatherForecastModule {}
