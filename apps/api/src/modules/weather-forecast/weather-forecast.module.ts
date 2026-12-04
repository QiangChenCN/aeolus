import { Module } from '@nestjs/common';
import { QweatherConfigService } from './qweather-config.service';
import { WeatherForecastController } from './weather-forecast.controller';
import { WeatherForecastService } from './weather-forecast.service';

@Module({
  controllers: [WeatherForecastController],
  providers: [WeatherForecastService, QweatherConfigService],
  exports: [WeatherForecastService, QweatherConfigService],
})
export class WeatherForecastModule {}
